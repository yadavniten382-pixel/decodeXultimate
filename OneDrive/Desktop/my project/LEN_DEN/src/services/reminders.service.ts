import { requireSupabase } from '../lib/supabase'
import { createMessageText, messageTypeForTransaction, normalizeWhatsAppPhone, paymentMessageType } from '../lib/whatsapp'
import type { ManagedTransaction } from '../types/financial.types'
import type {
  MessageDraft,
  MessageLanguage,
  MessageHistoryRecord,
  MessageType,
  ReminderInput,
  ReminderRecord,
  ReminderRule,
  ReminderView,
} from '../types/reminders.types'
import {
  cacheRemote,
  cancelLocalReminder,
  getLocalSettings,
  hasPendingLocalChanges,
  isNetworkFailure,
  listLocalManagedTransactions,
  listLocalMessages,
  listLocalReminderRules,
  listLocalReminders,
  readLocal,
  readLocalForOnline,
  readLocalList,
  removeLocalReminder,
  saveLocal,
  saveLocalReminder,
  saveLocalReminderRule,
} from './local/offline.local'
import type { Database } from '../types/database.types'
import type { StoreName } from '../lib/db/schema'

type TransactionRow = Database['public']['Tables']['transactions']['Row']
type PersonRow = Database['public']['Tables']['people']['Row']
type PaymentRow = Database['public']['Tables']['payments']['Row']
type ReminderRow = Database['public']['Tables']['reminders']['Row']
type PersonPreferenceRow = Database['public']['Tables']['person_reminder_preferences']['Row']
type TransactionPreferenceRow = Database['public']['Tables']['transaction_reminder_preferences']['Row']

const FOOTER = 'By LEN_DEN Money Manager'
const LOCAL_REMINDER_STORES: StoreName[] = [
  'people',
  'transactions',
  'payments',
  'reminders',
  'reminder_rules',
  'person_reminder_preferences',
  'transaction_reminder_preferences',
  'message_history',
]
const LOCAL_FINANCIAL_STORES: StoreName[] = ['people', 'transactions', 'payments', 'payment_audit']
const toCents = (amount: number) => Math.round((Number(amount) + Number.EPSILON) * 100)
const fromCents = (amount: number) => amount / 100
const sumPayments = (payments: Array<{ payment_amount: number }>) =>
  payments.reduce((total, payment) => total + toCents(payment.payment_amount), 0)
const remainingBalance = (amount: number, paid: number) => fromCents(Math.max(0, toCents(amount) - toCents(paid)))

function getScheduledAt(date: string, time: string, timezone: string) {
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute)
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  let guess = localAsUtc
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).map(({ type, value }) => [type, value]))
    const observedAsUtc = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
    )
    guess += localAsUtc - observedAsUtc
  }
  return new Date(guess).toISOString()
}

function validateReminder(input: ReminderInput) {
  if (!input.person_id || !input.transaction_id) throw new Error('Choose a person and related transaction.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.reminder_date)) throw new Error('Choose a valid reminder date.')
  const date = new Date(`${input.reminder_date}T00:00:00Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== input.reminder_date) {
    throw new Error('Choose a valid reminder date.')
  }
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.reminder_time)) throw new Error('Choose a valid reminder time.')
  if (!input.timezone.trim()) throw new Error('Choose a valid timezone.')
  if (!input.message.trim() || input.message.length > 4000) throw new Error('Enter a reminder message under 4,000 characters.')
  if (!input.message.trim().endsWith(FOOTER)) throw new Error('Keep the required LEN_DEN footer at the end of the message.')
  let scheduledAt: string
  try {
    scheduledAt = getScheduledAt(input.reminder_date, input.reminder_time, input.timezone)
  } catch {
    throw new Error('Choose a valid timezone.')
  }
  if (Number.isNaN(Date.parse(scheduledAt))) throw new Error('The selected timezone is not valid.')
  if (Date.parse(scheduledAt) <= Date.now()) throw new Error('Choose a reminder time in the future.')
  return { ...input, message: input.message.trim(), scheduled_at: scheduledAt }
}

export async function listReminders(userId: string): Promise<ReminderView[]> {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, LOCAL_REMINDER_STORES)) {
    return listLocalReminders(userId)
  }
  const supabase = requireSupabase()
  const reminders = []
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase
      .from('reminders')
      .select('*')
      .eq('user_id', userId)
      .order('scheduled_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + 499)
    if (error) {
      if (isNetworkFailure(error)) return listLocalReminders(userId)
      throw error
    }
    reminders.push(...(data ?? []))
    if ((data?.length ?? 0) < 500) break
  }
  if (!reminders.length) return []

  const transactionIds = [...new Set(reminders.flatMap((reminder) => reminder.transaction_id ? [reminder.transaction_id] : []))]
  const personIds = [...new Set(reminders.map((reminder) => reminder.person_id))]
  try {
    const [transactionsResult, peopleResult, paymentsResult] = await Promise.all([
      transactionIds.length
        ? supabase.from('transactions').select('id, user_id, transaction_type, amount, description, due_date').eq('user_id', userId).in('id', transactionIds)
        : Promise.resolve({ data: [], error: null }),
      supabase.from('people').select('id, user_id, full_name, phone').eq('user_id', userId).in('id', personIds),
      transactionIds.length
        ? supabase.from('payments').select('transaction_id, payment_amount').eq('user_id', userId).in('transaction_id', transactionIds)
        : Promise.resolve({ data: [], error: null }),
    ])
    if (transactionsResult.error) throw transactionsResult.error
    if (peopleResult.error) throw peopleResult.error
    if (paymentsResult.error) throw paymentsResult.error
    await Promise.all([
      cacheRemote('reminders', userId, reminders),
      cacheRemote('transactions', userId, transactionsResult.data ?? []),
      cacheRemote('people', userId, peopleResult.data ?? []),
    ])
    const transactions = new Map((transactionsResult.data ?? []).map((item) => [item.id, item]))
    const people = new Map((peopleResult.data ?? []).map((item) => [item.id, item]))
    const paid = new Map<string, number>()
    for (const payment of paymentsResult.data ?? []) {
      paid.set(payment.transaction_id, (paid.get(payment.transaction_id) ?? 0) + toCents(Number(payment.payment_amount)))
    }

    return reminders.map((reminder) => {
      const transaction = transactions.get(reminder.transaction_id)
      const person = people.get(reminder.person_id)
      return {
        ...reminder,
        person_name: person?.full_name ?? 'Person unavailable',
        phone: person?.phone ?? null,
        description: transaction?.description ?? 'Transaction unavailable',
        transaction_type: transaction?.transaction_type ?? 'lent',
        amount: Number(transaction?.amount ?? 0),
        remaining_balance: fromCents(Math.max(0, toCents(Number(transaction?.amount ?? 0)) - (paid.get(reminder.transaction_id) ?? 0))),
        due_date: transaction?.due_date ?? null,
      } as ReminderView
    })
  } catch (error) {
    if (isNetworkFailure(error)) return listLocalReminders(userId)
    throw error
  }
}

export async function listReminderRules(userId: string): Promise<ReminderRule[]> {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, ['reminder_rules'])) {
    return listLocalReminderRules(userId)
  }
  const { data, error } = await requireSupabase()
    .from('reminder_rules')
    .select('*')
    .eq('user_id', userId)
    .order('days_from_due', { ascending: true })
  if (error) {
    if (isNetworkFailure(error)) return listLocalReminderRules(userId)
    throw error
  }
  await cacheRemote('reminder_rules', userId, data ?? [])
  return data ?? []
}

export async function getReminderAccountSettings(userId: string) {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, ['user_settings'])) {
    const data = await getLocalSettings(userId)
    return { language: getMessageLanguage(data?.language), timezone: data?.timezone || 'Asia/Kathmandu' }
  }
  const { data, error } = await requireSupabase()
    .from('user_settings')
    .select('language, timezone')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) {
    if (isNetworkFailure(error)) {
      const local = await getLocalSettings(userId)
      return { language: getMessageLanguage(local?.language), timezone: local?.timezone || 'Asia/Kathmandu' }
    }
    throw error
  }
  if (data) await cacheRemote('user_settings', userId, [{ ...data, id: userId, user_id: userId }])
  return {
    language: getMessageLanguage(data?.language),
    timezone: data?.timezone || 'Asia/Kathmandu',
  }
}

export async function listAllManagedTransactions(userId: string): Promise<ManagedTransaction[]> {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, LOCAL_FINANCIAL_STORES)) {
    const filters = { status: 'all' as const, search: '', dateFrom: '', dateTo: '', personId: '', amountMin: '', amountMax: '', sort: 'due_asc' as const }
    const { rows } = await listLocalManagedTransactions(userId, null, filters, 1, Number.MAX_SAFE_INTEGER)
    return rows
  }
  const filters = {
    status: 'all' as const,
    search: '',
    dateFrom: '',
    dateTo: '',
    personId: '',
    amountMin: '',
    amountMax: '',
    sort: 'due_asc' as const,
  }
  const all: ManagedTransaction[] = []
  for (let page = 1; ; page += 1) {
    const { data, error } = await requireSupabase().rpc('get_managed_transactions', {
      p_type: null,
      p_status: 'all',
      p_search: '',
      p_date_from: null,
      p_date_to: null,
      p_person_id: null,
      p_amount_min: null,
      p_amount_max: null,
      p_sort: filters.sort,
      p_page: page,
      p_page_size: 100,
    })
    if (error) {
      if (isNetworkFailure(error)) {
        const { rows } = await listLocalManagedTransactions(userId, null, filters, 1, Number.MAX_SAFE_INTEGER)
        return rows
      }
      throw error
    }
    const rows = (data ?? []) as ManagedTransaction[]
    all.push(...rows)
    if (rows.length) await cacheRemote('transactions', userId, rows)
    if (rows.length < 100 || all.length >= (rows[0]?.total_count ?? 0)) return all
  }
}

export async function saveReminder(input: ReminderInput, userId: string, reminderId?: string) {
  const valid = validateReminder(input)
  const newRecordId = reminderId ?? crypto.randomUUID()
  const rowInput = {
    ...valid,
    status: 'pending' as const,
    delivery_status: 'scheduled' as const,
    attempt_count: 0,
    last_attempt_at: null,
    last_error: null,
    sent_at: null,
    rule_id: null,
  }
  if (!navigator.onLine || await hasPendingLocalChanges(userId, LOCAL_FINANCIAL_STORES)) {
    return saveLocalReminder(userId, rowInput, reminderId, newRecordId)
  }
  if (reminderId) {
    const cached = await readLocalForOnline<ReminderRow>('reminders', reminderId, userId)
    if (cached?.sync_status === 'pending' && cached.server_id === null) {
      return saveLocalReminder(userId, rowInput, reminderId, newRecordId)
    }
  }
  const supabase = requireSupabase()
  const { data: transaction, error: transactionError } = await supabase
    .from('transactions')
    .select('id, person_id, amount')
    .eq('id', valid.transaction_id)
    .eq('person_id', valid.person_id)
    .eq('user_id', userId)
    .maybeSingle()
  if (transactionError) {
    if (isNetworkFailure(transactionError)) return saveLocalReminder(userId, rowInput, reminderId, newRecordId)
    throw transactionError
  }
  if (!transaction) throw new Error('Choose a transaction belonging to the selected person.')
  const { data: existingPayments, error: paymentsError } = await supabase
    .from('payments')
    .select('payment_amount')
    .eq('transaction_id', valid.transaction_id)
    .eq('user_id', userId)
  if (paymentsError) {
    if (isNetworkFailure(paymentsError)) return saveLocalReminder(userId, rowInput, reminderId, newRecordId)
    throw paymentsError
  }
  const paid = sumPayments(existingPayments ?? [])
  if (toCents(Number(transaction.amount)) <= paid) throw new Error('A reminder cannot be scheduled for a completed transaction.')

  if (reminderId) {
    const { data, error } = await supabase
      .from('reminders')
      .update({
        person_id: valid.person_id,
        transaction_id: valid.transaction_id,
        reminder_date: valid.reminder_date,
        reminder_time: valid.reminder_time,
        timezone: valid.timezone,
        scheduled_at: valid.scheduled_at,
        channel: valid.channel,
        language: valid.language,
        message: valid.message,
        notes: valid.notes,
        delivery_status: 'scheduled',
      })
      .eq('id', reminderId)
      .eq('user_id', userId)
      .eq('status', 'pending')
      .select('*')
      .maybeSingle()
    if (error) {
      if (isNetworkFailure(error)) return saveLocalReminder(userId, rowInput, reminderId, newRecordId)
      throw error
    }
    if (!data) throw new Error('This reminder is no longer editable.')
    await cacheRemote('reminders', userId, [data])
    return data.id
  }

  const { data: duplicate, error: duplicateError } = await supabase
    .from('reminders')
    .select('id')
    .eq('user_id', userId)
    .eq('transaction_id', valid.transaction_id)
    .eq('scheduled_at', valid.scheduled_at)
    .in('status', ['pending', 'processing'])
    .maybeSingle()
  if (duplicateError && duplicateError.code !== 'PGRST116') {
    if (isNetworkFailure(duplicateError)) return saveLocalReminder(userId, rowInput, reminderId, newRecordId)
    throw duplicateError
  }
  if (duplicate) throw new Error('A reminder for this transaction is already scheduled at that time.')

  const { data, error } = await supabase
    .from('reminders')
    .insert({
      user_id: userId,
      person_id: valid.person_id,
      transaction_id: valid.transaction_id,
      reminder_date: valid.reminder_date,
      reminder_time: valid.reminder_time,
      timezone: valid.timezone,
      scheduled_at: valid.scheduled_at,
      channel: valid.channel,
      language: valid.language,
      message: valid.message,
      notes: valid.notes,
      status: 'pending',
    })
    .select('*')
    .single()
  if (error) {
    if (isNetworkFailure(error)) return saveLocalReminder(userId, rowInput, reminderId, newRecordId)
    throw error
  }
  await cacheRemote('reminders', userId, [data])
  return data.id
}

export async function cancelReminder(reminder: ReminderRecord, userId: string) {
  if (!navigator.onLine) return cancelLocalReminder(userId, reminder.id)
  const cachedReminder = await readLocalForOnline<ReminderRow>('reminders', reminder.id, userId)
  if (cachedReminder?.sync_status === 'pending') return cancelLocalReminder(userId, reminder.id)
  const { data, error } = await requireSupabase()
    .from('reminders')
    .update({ status: 'cancelled', delivery_status: 'cancelled' })
    .eq('id', reminder.id)
    .eq('user_id', userId)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle()
  if (error && !isNetworkFailure(error)) throw error
  if (!error && !data) throw new Error('Only pending reminders can be cancelled.')
  const cached = await readLocalForOnline<ReminderRow>('reminders', reminder.id, userId)
  if (cached) await saveLocal('reminders', { ...cached, status: 'cancelled', delivery_status: 'cancelled' }, error ? 'pending' : 'synced')
  else if (error) return cancelLocalReminder(userId, reminder.id)
}

export async function deleteReminder(reminder: ReminderRecord, userId: string) {
  if (!navigator.onLine) {
    return removeLocalReminder(userId, reminder.id)
  }
  const cachedReminder = await readLocalForOnline<ReminderRow>('reminders', reminder.id, userId)
  if (cachedReminder?.sync_status === 'pending') return removeLocalReminder(userId, reminder.id)
  const { data, error } = await requireSupabase().rpc('delete_sync_record', {
    p_table_name: 'reminders',
    p_record_id: reminder.id,
  })
  if (error && !isNetworkFailure(error)) throw error
  if (error) {
    return removeLocalReminder(userId, reminder.id)
  }
  if (!data) throw new Error('This reminder could not be found in your account.')
  const cached = await readLocalForOnline<ReminderRow>('reminders', reminder.id, userId)
  if (cached) {
    await removeLocalReminder(userId, reminder.id)
  }
}

export async function retryReminder(reminder: ReminderRecord) {
  if (!navigator.onLine || await hasPendingLocalChanges(reminder.user_id, LOCAL_REMINDER_STORES)) {
    throw new Error('Offline or unsynchronized reminder data is present. Retry only after resolving it online.')
  }
  const { data, error } = await requireSupabase().functions.invoke('process-reminders', {
    body: { reminder_id: reminder.id },
  })
  if (error) throw error
  if (data?.error) throw new Error(data.error)
  return data
}

export async function getReminderContext(userId: string, transactionId: string, personId?: string) {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, LOCAL_FINANCIAL_STORES)) {
    return getLocalReminderContext(userId, transactionId, personId)
  }
  try {
    const supabase = requireSupabase()
    const { data: transaction, error: transactionError } = await supabase
      .from('transactions')
      .select('id, user_id, person_id, transaction_type, amount, description, transaction_date, due_date')
      .eq('id', transactionId)
      .eq('user_id', userId)
      .maybeSingle()
    if (transactionError) throw transactionError
    if (!transaction) throw new Error('This transaction could not be found in your account.')
    if (personId && transaction.person_id !== personId) throw new Error('This transaction does not belong to the selected person.')
    const { data: person, error: personError } = await supabase
      .from('people').select('id, user_id, full_name, phone').eq('id', transaction.person_id).eq('user_id', userId).single()
    if (personError) throw personError
    const { data: payments, error: paymentsError } = await supabase
      .from('payments').select('*').eq('transaction_id', transactionId).eq('user_id', userId)
    if (paymentsError) throw paymentsError
    await Promise.all([
      cacheRemote('transactions', userId, [transaction]),
      cacheRemote('people', userId, [person]),
      cacheRemote('payments', userId, payments ?? []),
    ])
    return {
      transaction,
      person,
      totalPaid: fromCents(sumPayments(payments ?? [])),
    }
  } catch (error) {
    if (isNetworkFailure(error)) return getLocalReminderContext(userId, transactionId, personId)
    throw error
  }
}

async function getLocalReminderContext(userId: string, transactionId: string, personId?: string) {
  const [transaction, payments, people] = await Promise.all([
    readLocal<TransactionRow>('transactions', transactionId, userId),
    readLocalList<PaymentRow>('payments', userId),
    readLocalList<PersonRow>('people', userId),
  ])
  if (!transaction) throw new Error('This transaction is not available in the local database.')
  if (personId && transaction.person_id !== personId) throw new Error('This transaction does not belong to the selected person.')
  const person = people.find((item) => item.id === transaction.person_id)
  if (!person) throw new Error('This person is not available in the local database.')
  return {
    transaction,
    person,
    totalPaid: fromCents(sumPayments(payments.filter((payment) => payment.transaction_id === transactionId))),
  }
}

export function createTransactionMessage(
  transaction: ManagedTransaction,
  language: MessageLanguage = 'en',
): MessageDraft {
  const type = messageTypeForTransaction(transaction.transaction_type)
  return {
    message_type: type,
    person_id: transaction.person_id,
    transaction_id: transaction.id,
    language,
    message: createMessageText(type, {
      personName: transaction.person_name,
      transactionType: transaction.transaction_type,
      description: transaction.description,
      transactionAmount: Number(transaction.amount),
      transactionDate: transaction.transaction_date,
      dueDate: transaction.due_date,
      balance: Number(transaction.remaining_balance),
    }, language),
    recipient_name: transaction.person_name,
    recipient_phone: transaction.phone,
  }
}

export async function getTransactionMessageDraft(
  userId: string,
  transactionId: string,
  language: MessageLanguage = 'en',
): Promise<MessageDraft> {
  const { transaction, person, totalPaid } = await getReminderContext(userId, transactionId)
  const type = messageTypeForTransaction(transaction.transaction_type)
  return {
    message_type: type,
    person_id: person.id,
    transaction_id: transaction.id,
    language,
    message: createMessageText(type, {
      personName: person.full_name,
      transactionType: transaction.transaction_type,
      description: transaction.description,
      transactionAmount: Number(transaction.amount),
      transactionDate: transaction.transaction_date,
      dueDate: transaction.due_date,
      balance: remainingBalance(Number(transaction.amount), totalPaid),
    }, language),
    recipient_name: person.full_name,
    recipient_phone: person.phone,
  }
}

export async function createPaymentMessage(userId: string, paymentId: string, language: MessageLanguage = 'en'): Promise<MessageDraft> {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, LOCAL_FINANCIAL_STORES)) {
    return getLocalPaymentMessage(userId, paymentId, language)
  }
  try {
    const supabase = requireSupabase()
    const { data: payment, error: paymentError } = await supabase
      .from('payments')
      .select('*')
      .eq('id', paymentId)
      .eq('user_id', userId)
      .single()
    if (paymentError) throw paymentError
    const { data: transaction, error: transactionError } = await supabase
      .from('transactions')
      .select('id, user_id, person_id, transaction_type, amount, description, transaction_date, due_date')
      .eq('id', payment.transaction_id)
      .eq('user_id', userId)
      .single()
    if (transactionError) throw transactionError
    const [{ data: person, error: personError }, { data: payments, error: paymentsError }] = await Promise.all([
      supabase.from('people').select('id, user_id, full_name, phone').eq('id', transaction.person_id).eq('user_id', userId).single(),
      supabase.from('payments').select('*').eq('transaction_id', transaction.id).eq('user_id', userId),
    ])
    if (personError) throw personError
    if (paymentsError) throw paymentsError
    await Promise.all([
      cacheRemote('transactions', userId, [transaction]),
      cacheRemote('people', userId, [person]),
      cacheRemote('payments', userId, payments ?? []),
    ])
    const totalPaid = fromCents(sumPayments(payments ?? []))
    const type = paymentMessageType(transaction.transaction_type)
    return {
      message_type: type,
      person_id: person.id,
      transaction_id: transaction.id,
      payment_id: payment.id,
      language,
      message: createMessageText(type, {
        personName: person.full_name,
        transactionType: transaction.transaction_type,
        description: transaction.description,
        transactionAmount: Number(transaction.amount),
        transactionDate: transaction.transaction_date,
        dueDate: transaction.due_date,
        paymentAmount: Number(payment.payment_amount),
        paymentDate: payment.payment_date,
        totalPaid,
        balance: remainingBalance(Number(transaction.amount), totalPaid),
        receiptNumber: payment.receipt_number || payment.reference_number,
      }, language),
      recipient_name: person.full_name,
      recipient_phone: person.phone,
    }
  } catch (error) {
    if (isNetworkFailure(error)) return getLocalPaymentMessage(userId, paymentId, language)
    throw error
  }
}

async function getLocalPaymentMessage(userId: string, paymentId: string, language: MessageLanguage): Promise<MessageDraft> {
  const payment = await readLocal<PaymentRow>('payments', paymentId, userId)
  if (!payment) throw new Error('This payment is not available in the local database.')
  const { transaction, person, totalPaid } = await getLocalReminderContext(userId, payment.transaction_id)
  const type = paymentMessageType(transaction.transaction_type)
  return {
    message_type: type,
    person_id: person.id,
    transaction_id: transaction.id,
    payment_id: payment.id,
    language,
    message: createMessageText(type, {
      personName: person.full_name,
      transactionType: transaction.transaction_type,
      description: transaction.description,
      transactionAmount: Number(transaction.amount),
      transactionDate: transaction.transaction_date,
      dueDate: transaction.due_date,
      paymentAmount: Number(payment.payment_amount),
      paymentDate: payment.payment_date,
      totalPaid,
      balance: remainingBalance(Number(transaction.amount), totalPaid),
      receiptNumber: payment.receipt_number || payment.reference_number,
    }, language),
    recipient_name: person.full_name,
    recipient_phone: person.phone,
  }
}

export function createReminderMessage(
  reminder: ReminderView,
  type: Extract<MessageType, 'upcoming_reminder' | 'overdue_reminder'>,
  language: MessageLanguage = 'en',
): MessageDraft {
  const overdueDays = reminder.due_date
    ? Math.max(0, Math.floor((Date.now() - new Date(`${reminder.due_date}T00:00:00Z`).getTime()) / 86_400_000))
    : 0
  return {
    message_type: type,
    person_id: reminder.person_id,
    transaction_id: reminder.transaction_id,
    reminder_id: reminder.id,
    language,
    message: createMessageText(type, {
      personName: reminder.person_name,
      transactionType: reminder.transaction_type,
      description: reminder.description,
      transactionAmount: reminder.amount,
      transactionDate: reminder.reminder_date,
      dueDate: reminder.due_date,
      balance: reminder.remaining_balance,
      overdueDays,
    }, language),
    recipient_name: reminder.person_name,
    recipient_phone: reminder.phone,
  }
}

export async function saveReminderRule(
  rule: Omit<ReminderRule, 'id' | 'user_id'>,
  userId: string,
  ruleId?: string,
) {
  if (!Number.isInteger(rule.days_from_due) || rule.days_from_due < -30 || rule.days_from_due > 90) {
    throw new Error('Reminder timing must be between 30 days before and 90 days after the due date.')
  }
  const values = {
    days_from_due: rule.days_from_due,
    reminder_time: rule.reminder_time,
    timezone: rule.timezone,
    language: rule.language,
    channel: rule.channel,
    enabled: rule.enabled,
  }
  if (!navigator.onLine || await hasPendingLocalChanges(userId, ['reminder_rules'])) {
    await saveLocalReminderRule(userId, values, ruleId)
    return
  }
  try {
    const supabase = requireSupabase()
    const result = ruleId
      ? await supabase.from('reminder_rules').update(values).eq('id', ruleId).eq('user_id', userId).select('*').maybeSingle()
      : await supabase.from('reminder_rules').upsert({ ...values, user_id: userId }, { onConflict: 'user_id,days_from_due' }).select('*').single()
    if (result.error) throw result.error
    if (!result.data) throw new Error('This reminder rule could not be found in your account.')
    await cacheRemote('reminder_rules', userId, [result.data])
  } catch (error) {
    if (isNetworkFailure(error)) {
      await saveLocalReminderRule(userId, values, ruleId)
      return
    }
    throw error
  }
}

export async function updatePersonReminderPreferences(
  userId: string,
  personId: string,
  preferences: { whatsapp_opted_out?: boolean; automatic_reminders_enabled?: boolean },
) {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, ['person_reminder_preferences'])) {
    const id = `${userId}:${personId}`
    const current = await readLocal<PersonPreferenceRow & { id: string }>('person_reminder_preferences', id, userId)
    await saveLocal('person_reminder_preferences', {
      ...(current ?? { id, user_id: userId, person_id: personId, whatsapp_opted_out: false, automatic_reminders_enabled: false, updated_at: new Date().toISOString() }),
      ...preferences,
      updated_at: new Date().toISOString(),
    })
    return
  }
  try {
    const { data, error } = await requireSupabase()
      .from('person_reminder_preferences')
      .upsert({ user_id: userId, person_id: personId, ...preferences }, { onConflict: 'user_id,person_id' })
      .select('user_id, person_id, whatsapp_opted_out, automatic_reminders_enabled, updated_at')
      .single()
    if (error) throw error
    await cacheRemote('person_reminder_preferences', userId, [{ ...data, id: `${userId}:${personId}` }])
  } catch (error) {
    if (!isNetworkFailure(error)) throw error
    const id = `${userId}:${personId}`
    const current = await readLocal<PersonPreferenceRow & { id: string }>('person_reminder_preferences', id, userId)
    await saveLocal('person_reminder_preferences', {
      ...(current ?? { id, user_id: userId, person_id: personId, whatsapp_opted_out: false, automatic_reminders_enabled: false, updated_at: new Date().toISOString() }),
      ...preferences,
      updated_at: new Date().toISOString(),
    })
  }
}

export async function listTransactionReminderPreferences(userId: string, transactionIds: string[]) {
  if (!transactionIds.length) return new Map<string, boolean>()
  if (!navigator.onLine || await hasPendingLocalChanges(userId, ['transaction_reminder_preferences'])) {
    const preferences = await readLocalList<TransactionPreferenceRow & { id: string }>('transaction_reminder_preferences', userId)
    return new Map(preferences.filter((item) => transactionIds.includes(item.transaction_id)).map((item) => [item.transaction_id, item.automatic_reminders_enabled]))
  }
  try {
    const { data, error } = await requireSupabase()
      .from('transaction_reminder_preferences')
      .select('user_id, transaction_id, automatic_reminders_enabled')
      .eq('user_id', userId)
      .in('transaction_id', transactionIds)
    if (error) throw error
    if (data?.length) {
      await cacheRemote('transaction_reminder_preferences', userId, data.map((item) => ({ ...item, id: `${userId}:${item.transaction_id}` })))
    }
    return new Map((data ?? []).map((item) => [item.transaction_id, item.automatic_reminders_enabled]))
  } catch (error) {
    if (!isNetworkFailure(error)) throw error
    const preferences = await readLocalList<TransactionPreferenceRow & { id: string }>('transaction_reminder_preferences', userId)
    return new Map(preferences.filter((item) => transactionIds.includes(item.transaction_id)).map((item) => [item.transaction_id, item.automatic_reminders_enabled]))
  }
}

export async function updateTransactionReminderPreference(userId: string, transactionId: string, enabled: boolean) {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, ['transaction_reminder_preferences'])) {
    const id = `${userId}:${transactionId}`
    const current = await readLocal<TransactionPreferenceRow & { id: string }>('transaction_reminder_preferences', id, userId)
    await saveLocal('transaction_reminder_preferences', {
      ...(current ?? { id, user_id: userId, transaction_id: transactionId, automatic_reminders_enabled: false, updated_at: new Date().toISOString() }),
      automatic_reminders_enabled: enabled,
      updated_at: new Date().toISOString(),
    })
    return
  }
  try {
    const { data, error } = await requireSupabase()
      .from('transaction_reminder_preferences')
      .upsert({ user_id: userId, transaction_id: transactionId, automatic_reminders_enabled: enabled }, { onConflict: 'user_id,transaction_id' })
      .select('user_id, transaction_id, automatic_reminders_enabled, updated_at')
      .single()
    if (error) throw error
    await cacheRemote('transaction_reminder_preferences', userId, [{ ...data, id: `${userId}:${transactionId}` }])
  } catch (error) {
    if (!isNetworkFailure(error)) throw error
    const id = `${userId}:${transactionId}`
    const current = await readLocal<TransactionPreferenceRow & { id: string }>('transaction_reminder_preferences', id, userId)
    await saveLocal('transaction_reminder_preferences', {
      ...(current ?? { id, user_id: userId, transaction_id: transactionId, automatic_reminders_enabled: false, updated_at: new Date().toISOString() }),
      automatic_reminders_enabled: enabled,
      updated_at: new Date().toISOString(),
    })
  }
}

export async function getPersonReminderPreferences(userId: string, personId: string) {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, ['person_reminder_preferences'])) {
    const current = await readLocal<PersonPreferenceRow & { id: string }>('person_reminder_preferences', `${userId}:${personId}`, userId)
    return current
      ? { whatsapp_opted_out: current.whatsapp_opted_out, automatic_reminders_enabled: current.automatic_reminders_enabled }
      : { whatsapp_opted_out: false, automatic_reminders_enabled: false }
  }
  try {
    const { data, error } = await requireSupabase()
      .from('person_reminder_preferences')
      .select('whatsapp_opted_out, automatic_reminders_enabled')
      .eq('user_id', userId)
      .eq('person_id', personId)
      .maybeSingle()
    if (error) throw error
    if (data) await cacheRemote('person_reminder_preferences', userId, [{ ...data, id: `${userId}:${personId}`, user_id: userId, person_id: personId }])
    return data ?? { whatsapp_opted_out: false, automatic_reminders_enabled: false }
  } catch (error) {
    if (!isNetworkFailure(error)) throw error
    const current = await readLocal<PersonPreferenceRow & { id: string }>('person_reminder_preferences', `${userId}:${personId}`, userId)
    return current
      ? { whatsapp_opted_out: current.whatsapp_opted_out, automatic_reminders_enabled: current.automatic_reminders_enabled }
      : { whatsapp_opted_out: false, automatic_reminders_enabled: false }
  }
}

export function createWhatsAppLink(phone: string | null, message: string) {
  const normalized = normalizeWhatsAppPhone(phone)
  if (!normalized) throw new Error('Enter a valid phone number in the person profile before opening WhatsApp.')
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`
}

export async function getWhatsAppConfiguration() {
  if (!navigator.onLine) {
    return { configured: false, template_languages: [], delivery_webhook_configured: false, scheduler_configured: false }
  }
  const { data, error } = await requireSupabase().functions.invoke('send-whatsapp', { body: { action: 'configuration' } })
  if (error) throw error
  return data as {
    configured: boolean
    template_languages: string[]
    delivery_webhook_configured: boolean
    scheduler_configured: boolean
  }
}

export async function sendOfficialWhatsAppMessage(draft: MessageDraft, idempotencyKey: string) {
  if (!navigator.onLine) throw new Error('You are offline. WhatsApp messages are not sent from offline mode.')
  const { data, error } = await requireSupabase().functions.invoke('send-whatsapp', {
    body: {
      action: 'send',
      message_type: draft.message_type,
      person_id: draft.person_id,
      transaction_id: draft.transaction_id,
      payment_id: draft.payment_id ?? null,
      reminder_id: draft.reminder_id ?? null,
      language: draft.language,
      idempotency_key: idempotencyKey,
    },
  })
  if (error) throw error
  if (data?.error) throw new Error(data.error)
  return data as { id: string; delivery_status: string; api_message_id: string | null }
}

export async function logManualWhatsAppInitiation(draft: MessageDraft) {
  if (!navigator.onLine) throw new Error('You are offline. WhatsApp messages cannot be initiated in offline mode.')
  const { error } = await requireSupabase().rpc('log_manual_whatsapp_message', {
    p_person_id: draft.person_id,
    p_transaction_id: draft.transaction_id,
    p_payment_id: draft.payment_id ?? null,
    p_reminder_id: draft.reminder_id ?? null,
    p_message_type: draft.message_type,
    p_message_content: draft.message,
    p_recipient_phone: normalizeWhatsAppPhone(draft.recipient_phone) ?? '',
    p_idempotency_key: crypto.randomUUID(),
  })
  if (error) throw error
}

export async function listMessageHistory(userId: string, personId?: string): Promise<MessageHistoryRecord[]> {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, LOCAL_REMINDER_STORES)) {
    return listLocalMessages(userId, personId)
  }
  const records: MessageHistoryRecord[] = []
  for (let offset = 0; ; offset += 500) {
    let query = requireSupabase()
      .from('message_history')
      .select('id, person_id, transaction_id, payment_id, reminder_id, message_type, message_content, recipient_phone, delivery_status, api_message_id, failure_reason, sent_at, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + 499)
    if (personId) query = query.eq('person_id', personId)
    const { data, error } = await query
    if (error) {
      if (isNetworkFailure(error)) return listLocalMessages(userId, personId)
      throw error
    }
    records.push(...(data ?? []))
    if ((data?.length ?? 0) < 500) {
      await cacheRemote('message_history', userId, records.map((record) => ({ ...record, user_id: userId })))
      return records
    }
  }
}

export function getMessageLanguage(value: string | null | undefined): MessageLanguage {
  return value === 'ne' ? 'ne' : 'en'
}
