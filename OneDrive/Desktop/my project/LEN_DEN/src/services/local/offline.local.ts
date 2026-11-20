import { cacheServerRecords, deleteLocal, getLocal, hasPendingLocalChanges as hasPendingChangesInDatabase, listLocal, putLocal, putLocalBatch } from '../../lib/db/database'
import type { LocalRecord, StoreName, SyncStatus } from '../../lib/db/schema'
import type { FinancialPaymentInput, FinancialTransactionInput, ManagedTransaction, PaymentHistoryFilters, PaymentHistoryRecord, TransactionFilters, TransactionSummary } from '../../types/financial.types'
import type { Database, Profile, TransactionType } from '../../types/database.types'
import type { PeopleActivityFilter, PeopleDashboardSummary, PeopleSort, PersonInput, PersonSummary } from '../../types/people.types'

type TableRows = Database['public']['Tables']
type PersonRow = TableRows['people']['Row']
type TransactionRow = TableRows['transactions']['Row']
type PaymentRow = TableRows['payments']['Row']
type ReminderRow = TableRows['reminders']['Row']
type SettingsRow = TableRows['user_settings']['Row']
type RuleRow = TableRows['reminder_rules']['Row']
type MessageRow = TableRows['message_history']['Row']

const cents = (value: number) => Math.round((Number(value) + Number.EPSILON) * 100)
const money = (value: number) => value / 100
const lower = (value: string | null | undefined) => (value ?? '').toLocaleLowerCase()

export async function readLocal<T extends { id: string; user_id: string }>(store: StoreName, id: string, userId: string) {
  return getLocal<T>(store, id, userId)
}

export async function readLocalForOnline<T extends { id: string; user_id: string }>(store: StoreName, id: string, userId: string) {
  try {
    return await readLocal<T>(store, id, userId)
  } catch (error) {
    if (typeof navigator === 'undefined' || !navigator.onLine) throw error
    return null
  }
}

export async function readLocalList<T extends { id: string; user_id: string }>(store: StoreName, userId: string) {
  return listLocal<T>(store, userId)
}

export async function cacheRemote<T extends { id: string; user_id: string }>(store: StoreName, userId: string, rows: T[]) {
  return cacheServerRecords(store, userId, rows)
}

export async function saveLocal<T extends { id: string; user_id: string }>(store: StoreName, row: T, syncStatus: SyncStatus = 'pending') {
  return putLocal(store, row, syncStatus)
}

export async function removeLocal<T extends { id: string; user_id: string }>(store: StoreName, id: string, userId: string, syncStatus: SyncStatus = 'pending') {
  return deleteLocal<T>(store, id, userId, syncStatus)
}

export function hasPendingLocalChanges(userId: string, stores: StoreName[]) {
  return hasPendingChangesInDatabase(userId, stores).catch((error: unknown) => {
    if (typeof navigator === 'undefined' || !navigator.onLine) throw error
    return false
  })
}

export function isNetworkFailure(error?: unknown) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  const message = error instanceof Error ? error.message : ''
  return /fetch failed|failed to fetch|network error|network request|load failed|offline|connection|err_internet_disconnected|err_network_changed|econnreset|etimedout/i.test(message)
}

async function localPeople(userId: string) {
  return readLocalList<PersonRow>('people', userId)
}

async function localTransactions(userId: string) {
  return readLocalList<TransactionRow>('transactions', userId)
}

async function localPayments(userId: string) {
  return readLocalList<PaymentRow>('payments', userId)
}

function paidByTransaction(payments: Array<Pick<PaymentRow, 'transaction_id' | 'payment_amount'>>) {
  const totals = new Map<string, number>()
  for (const payment of payments) {
    totals.set(payment.transaction_id, (totals.get(payment.transaction_id) ?? 0) + cents(payment.payment_amount))
  }
  return totals
}

function statusFor(transaction: TransactionRow, paid: number) {
  if (paid >= cents(transaction.amount)) return 'completed' as const
  if (transaction.due_date && transaction.due_date < new Date().toISOString().slice(0, 10)) return 'overdue' as const
  if (paid > 0) return 'partially_paid' as const
  return 'pending' as const
}

export async function listLocalManagedTransactions(
  userId: string,
  type: TransactionType | null,
  filters: TransactionFilters,
  page: number,
  pageSize: number,
) {
  const [transactions, people, payments] = await Promise.all([localTransactions(userId), localPeople(userId), localPayments(userId)])
  const peopleById = new Map(people.map((person) => [person.id, person]))
  const paid = paidByTransaction(payments)
  const search = lower(filters.search.trim())
  const amountMin = filters.amountMin === '' ? null : Number(filters.amountMin)
  const amountMax = filters.amountMax === '' ? null : Number(filters.amountMax)
  const phoneNeedle = filters.search.replace(/\D/g, '')
  const rows: ManagedTransaction[] = transactions.flatMap((transaction) => {
    const person = peopleById.get(transaction.person_id)
    if (!person || (type && transaction.transaction_type !== type)) return []
    const amountPaid = paid.get(transaction.id) ?? 0
    const remaining = Math.max(0, cents(transaction.amount) - amountPaid)
    const status = statusFor(transaction, amountPaid)
    const matchesSearch = !search || lower(person.full_name).includes(search)
      || lower(person.phone).includes(search)
      || lower(transaction.description).includes(search)
      || transaction.id.toLocaleLowerCase().includes(search)
      || Boolean(phoneNeedle && (person.phone ?? '').replace(/\D/g, '').includes(phoneNeedle))
    if (!matchesSearch || (filters.status !== 'all' && filters.status !== status)
      || (filters.personId && transaction.person_id !== filters.personId)
      || (filters.dateFrom && transaction.transaction_date < filters.dateFrom)
      || (filters.dateTo && transaction.transaction_date > filters.dateTo)
      || (amountMin !== null && Number(transaction.amount) < amountMin)
      || (amountMax !== null && Number(transaction.amount) > amountMax)) return []
    return [{
      ...transaction,
      person_name: person.full_name,
      phone: person.phone,
      amount_repaid: money(amountPaid),
      remaining_balance: money(remaining),
      status,
      total_count: 0,
    }]
  })

  rows.sort((a, b) => {
    switch (filters.sort) {
      case 'date_asc': return a.transaction_date.localeCompare(b.transaction_date) || a.id.localeCompare(b.id)
      case 'amount_desc': return b.amount - a.amount || a.id.localeCompare(b.id)
      case 'amount_asc': return a.amount - b.amount || a.id.localeCompare(b.id)
      case 'due_asc': return (a.due_date ?? '9999-12-31').localeCompare(b.due_date ?? '9999-12-31') || a.id.localeCompare(b.id)
      case 'name_asc': return a.person_name.localeCompare(b.person_name) || a.id.localeCompare(b.id)
      default: return b.transaction_date.localeCompare(a.transaction_date) || b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id)
    }
  })
  const totalCount = rows.length
  const start = Math.max(0, page - 1) * pageSize
  return { rows: rows.slice(start, start + pageSize).map((row) => ({ ...row, total_count: totalCount })), totalCount }
}

export async function getLocalTransactionSummary(userId: string, type: TransactionType): Promise<TransactionSummary> {
  const [transactions, payments] = await Promise.all([localTransactions(userId), localPayments(userId)])
  const paid = paidByTransaction(payments)
  const selected = transactions.filter((transaction) => transaction.transaction_type === type)
  const today = new Date().toISOString().slice(0, 10)
  const totalAmount = selected.reduce((total, transaction) => total + cents(transaction.amount), 0)
  const totalRepaid = selected.reduce((total, transaction) => total + (paid.get(transaction.id) ?? 0), 0)
  const totalOutstanding = selected.reduce((total, transaction) => total + Math.max(0, cents(transaction.amount) - (paid.get(transaction.id) ?? 0)), 0)
  return {
    totalAmount: money(totalAmount),
    totalRepaid: money(totalRepaid),
    totalOutstanding: money(totalOutstanding),
    transactionCount: selected.length,
    overdueCount: selected.filter((transaction) => Boolean(transaction.due_date && transaction.due_date < today && (paid.get(transaction.id) ?? 0) < cents(transaction.amount))).length,
  }
}

export async function listLocalPeople(
  userId: string,
  search: string,
  activity: PeopleActivityFilter,
  sort: PeopleSort,
  page: number,
  pageSize: number,
) {
  const [people, transactions, payments] = await Promise.all([localPeople(userId), localTransactions(userId), localPayments(userId)])
  const paid = paidByTransaction(payments)
  const query = lower(search.trim())
  const rows = people.map((person) => {
    const personTransactions = transactions.filter((transaction) => transaction.person_id === person.id)
    const sums = personTransactions.reduce((totals, transaction) => {
      const amount = cents(transaction.amount)
      const paidAmount = paid.get(transaction.id) ?? 0
      if (transaction.transaction_type === 'lent') {
        totals.total_lent += amount
        totals.total_received += paidAmount
        totals.remaining_receivable += Math.max(0, amount - paidAmount)
      } else {
        totals.total_borrowed += amount
        totals.total_paid += paidAmount
        totals.remaining_payable += Math.max(0, amount - paidAmount)
      }
      return totals
    }, { total_lent: 0, total_borrowed: 0, total_received: 0, total_paid: 0, remaining_receivable: 0, remaining_payable: 0 })
    return {
      ...person,
      total_lent: money(sums.total_lent),
      total_borrowed: money(sums.total_borrowed),
      total_received: money(sums.total_received),
      total_paid: money(sums.total_paid),
      remaining_receivable: money(sums.remaining_receivable),
      remaining_payable: money(sums.remaining_payable),
      last_transaction_date: personTransactions.map(({ transaction_date }) => transaction_date).sort().at(-1) ?? null,
      total_count: 0,
    } satisfies PersonSummary
  }).filter((person) => {
    const hasLent = person.total_lent > 0
    const hasBorrowed = person.total_borrowed > 0
    return (!query || lower(person.full_name).includes(query) || lower(person.phone).includes(query) || lower(person.address).includes(query))
      && (activity === 'all' || (activity === 'lent' ? hasLent : hasBorrowed))
  })
  rows.sort((a, b) => sort === 'outstanding'
    ? (b.remaining_receivable + b.remaining_payable) - (a.remaining_receivable + a.remaining_payable) || a.full_name.localeCompare(b.full_name)
    : a.full_name.localeCompare(b.full_name))
  const totalCount = rows.length
  const start = Math.max(0, page - 1) * pageSize
  return { people: rows.slice(start, start + pageSize).map((person) => ({ ...person, total_count: totalCount })), totalCount }
}

export async function getLocalPersonSummary(userId: string, personId: string) {
  const { people } = await listLocalPeople(userId, '', 'all', 'alphabetical', 1, Number.MAX_SAFE_INTEGER)
  return people.find((person) => person.id === personId) ?? null
}

export async function getLocalPeopleDashboardSummary(userId: string): Promise<PeopleDashboardSummary> {
  const { people } = await listLocalPeople(userId, '', 'all', 'alphabetical', 1, Number.MAX_SAFE_INTEGER)
  const all = await localPeople(userId)
  return {
    totalPeople: all.length,
    peopleWithReceivable: people.filter((person) => person.remaining_receivable > 0).length,
    peopleWithPayable: people.filter((person) => person.remaining_payable > 0).length,
    recentlyAdded: [...all].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 5).map(({ id, full_name, phone, created_at }) => ({ id, full_name, phone, created_at })),
  }
}

export async function getLocalSettings(userId: string) {
  const rows = await readLocalList<SettingsRow & { id: string }>('user_settings', userId)
  return rows[0] ?? null
}

export async function saveLocalSettings(
  userId: string,
  values: Pick<SettingsRow, 'language' | 'timezone'>,
  syncStatus: SyncStatus = 'pending',
) {
  const current = await getLocalSettings(userId)
  const now = new Date().toISOString()
  const row: SettingsRow & { id: string } = {
    id: current?.id ?? userId,
    user_id: userId,
    currency: current?.currency ?? 'NPR',
    language: values.language,
    timezone: values.timezone,
    created_at: current?.created_at ?? now,
    updated_at: now,
  }
  await saveLocal('user_settings', row, syncStatus)
  return row
}

export async function listLocalReminders(userId: string) {
  const [reminders, transactions, people, payments] = await Promise.all([
    readLocalList<ReminderRow>('reminders', userId),
    localTransactions(userId),
    localPeople(userId),
    localPayments(userId),
  ])
  const transactionsById = new Map(transactions.map((transaction) => [transaction.id, transaction]))
  const peopleById = new Map(people.map((person) => [person.id, person]))
  const paid = paidByTransaction(payments)
  return reminders.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at) || a.id.localeCompare(b.id)).map((reminder) => {
    const transaction = transactionsById.get(reminder.transaction_id)
    const person = peopleById.get(reminder.person_id)
    return {
      ...reminder,
      person_name: person?.full_name ?? 'Person unavailable',
      phone: person?.phone ?? null,
      description: transaction?.description ?? 'Transaction unavailable',
      transaction_type: transaction?.transaction_type ?? 'lent',
      amount: Number(transaction?.amount ?? 0),
      remaining_balance: Math.max(0, money(cents(transaction?.amount ?? 0) - (paid.get(reminder.transaction_id) ?? 0))),
      due_date: transaction?.due_date ?? null,
    }
  })
}

export async function saveLocalReminder(userId: string, input: Omit<ReminderRow, 'id' | 'user_id' | 'created_at' | 'updated_at' | 'attempt_count' | 'last_attempt_at' | 'last_error' | 'sent_at' | 'rule_id' | 'idempotency_key'>, reminderId?: string, newRecordId?: string) {
  const [person, transaction, payments, reminders] = await Promise.all([
    readLocal<PersonRow>('people', input.person_id, userId),
    readLocal<TransactionRow>('transactions', input.transaction_id, userId),
    localPayments(userId),
    readLocalList<ReminderRow>('reminders', userId),
  ])
  if (!person || !transaction || transaction.person_id !== person.id) {
    throw new Error('Choose a person and transaction available in this account’s local database.')
  }
  const paid = paidByTransaction(payments).get(transaction.id) ?? 0
  if (paid >= cents(transaction.amount)) throw new Error('A reminder cannot be scheduled for a completed transaction.')
  if (reminderId) {
    const existing = reminders.find((reminder) => reminder.id === reminderId)
    if (!existing || existing.status !== 'pending') throw new Error('This reminder is no longer editable.')
    await saveLocal('reminders', { ...existing, ...input, updated_at: new Date().toISOString() })
    return reminderId
  }
  if (reminders.some((reminder) => reminder.transaction_id === transaction.id
    && reminder.scheduled_at === input.scheduled_at
    && ['pending', 'processing'].includes(reminder.status))) {
    throw new Error('A reminder for this transaction is already scheduled at that time.')
  }
  const now = new Date().toISOString()
  const id = newRecordId ?? crypto.randomUUID()
  const row: ReminderRow = {
    ...input,
    id,
    user_id: userId,
    status: 'pending',
    attempt_count: 0,
    last_attempt_at: null,
    last_error: null,
    sent_at: null,
    rule_id: null,
    idempotency_key: id,
    created_at: now,
    updated_at: now,
  }
  await saveLocal('reminders', row)
  return id
}

export async function cancelLocalReminder(userId: string, reminderId: string) {
  const reminder = await readLocal<ReminderRow>('reminders', reminderId, userId)
  if (!reminder || reminder.status !== 'pending') throw new Error('Only pending reminders can be cancelled.')
  await saveLocal('reminders', { ...reminder, status: 'cancelled', delivery_status: 'cancelled', updated_at: new Date().toISOString() })
}

export async function removeLocalReminder(userId: string, reminderId: string) {
  const reminder = await readLocal<ReminderRow>('reminders', reminderId, userId)
  if (!reminder || reminder.status !== 'pending') throw new Error('Only pending reminders can be deleted.')
  await removeLocal<ReminderRow>('reminders', reminderId, userId)
}

export async function listLocalReminderRules(userId: string) {
  return readLocalList<RuleRow>('reminder_rules', userId)
}

export async function saveLocalReminderRule(userId: string, input: Omit<RuleRow, 'id' | 'user_id' | 'created_at' | 'updated_at'>, ruleId?: string) {
  const rules = await listLocalReminderRules(userId)
  const existing = ruleId ? rules.find((rule) => rule.id === ruleId) : rules.find((rule) => rule.days_from_due === input.days_from_due)
  const now = new Date().toISOString()
  const row: RuleRow = { ...input, id: existing?.id ?? crypto.randomUUID(), user_id: userId, created_at: existing?.created_at ?? now, updated_at: now }
  await saveLocal('reminder_rules', row)
  return row
}

export async function listLocalMessages(userId: string, personId?: string) {
  const messages = await readLocalList<MessageRow>('message_history', userId)
  return messages.filter((message) => !personId || message.person_id === personId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
}

export async function listLocalFinancialPeople(userId: string) {
  const people = await localPeople(userId)
  return people.map(({ id, full_name, phone }) => ({ id, full_name, phone }))
    .sort((a, b) => a.full_name.localeCompare(b.full_name))
}

export async function listLocalPersonTransactions(userId: string, personId: string) {
  const transactions = await localTransactions(userId)
  return transactions.filter((transaction) => transaction.person_id === personId)
    .sort((a, b) => b.transaction_date.localeCompare(a.transaction_date) || b.created_at.localeCompare(a.created_at))
}

export async function listLocalPayments(userId: string, filters: PaymentHistoryFilters, options: { personId?: string; transactionId?: string; pageSize?: number; maxRows?: number } = {}) {
  const [payments, transactions, people] = await Promise.all([localPayments(userId), localTransactions(userId), localPeople(userId)])
  const transactionsById = new Map(transactions.map((transaction) => [transaction.id, transaction]))
  const peopleById = new Map(people.map((person) => [person.id, person]))
  const candidates = payments.flatMap((payment) => {
    const transaction = transactionsById.get(payment.transaction_id)
    const person = transaction ? peopleById.get(transaction.person_id) : null
    if (!transaction || !person) return []
    return [{ payment, transaction, person }]
  }).sort((a, b) => a.payment.payment_date.localeCompare(b.payment.payment_date)
    || a.payment.created_at.localeCompare(b.payment.created_at) || a.payment.id.localeCompare(b.payment.id))
  const runningTotals = new Map<string, number>()
  const records = candidates.map(({ payment, transaction, person }) => {
    const previousPaid = runningTotals.get(transaction.id) ?? 0
    const after = previousPaid + cents(payment.payment_amount)
    runningTotals.set(transaction.id, after)
    return {
      id: payment.id,
      transaction_id: transaction.id,
      person_id: person.id,
      transaction_type: transaction.transaction_type,
      description: transaction.description,
      person_name: person.full_name,
      phone: person.phone,
      original_amount: Number(transaction.amount),
      payment_amount: Number(payment.payment_amount),
      payment_date: payment.payment_date,
      transaction_date: transaction.transaction_date,
      payment_method: payment.payment_method,
      reference_number: payment.reference_number,
      receipt_number: payment.receipt_number,
      notes: payment.notes,
      previous_paid: money(previousPaid),
      total_paid_after: money(after),
      remaining_balance: money(Math.max(0, cents(transaction.amount) - after)),
      created_at: payment.created_at,
      total_count: 0,
    } satisfies PaymentHistoryRecord
  }).filter((record) => (!options.personId || record.person_id === options.personId)
    && (!options.transactionId || record.transaction_id === options.transactionId)
    && (!filters.dateFrom || record.payment_date >= filters.dateFrom)
    && (!filters.dateTo || record.payment_date <= filters.dateTo)
    && (!filters.paymentMethod || record.payment_method === filters.paymentMethod)
    && (!filters.search.trim() || [record.person_name, record.phone, record.description, record.receipt_number, record.reference_number].some((value) => lower(value).includes(lower(filters.search.trim())))))

  records.sort((a, b) => {
    switch (filters.sort) {
      case 'date_asc': return a.payment_date.localeCompare(b.payment_date) || a.id.localeCompare(b.id)
      case 'amount_desc': return b.payment_amount - a.payment_amount || a.id.localeCompare(b.id)
      case 'amount_asc': return a.payment_amount - b.payment_amount || a.id.localeCompare(b.id)
      default: return b.payment_date.localeCompare(a.payment_date) || b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id)
    }
  })
  const totalCount = records.length
  const count = Math.min(options.maxRows ?? options.pageSize ?? totalCount, options.maxRows ?? options.pageSize ?? totalCount)
  return records.slice(0, count).map((record) => ({ ...record, total_count: totalCount }))
}

export async function upsertLocalPerson(userId: string, input: PersonInput, personId?: string, newRecordId?: string) {
  const existing = personId ? await readLocal<PersonRow>('people', personId, userId) : null
  if (personId && !existing) throw new Error('This person is not available in the local database. Connect while online to load it first.')
  const now = new Date().toISOString()
  const row: PersonRow = {
    id: personId ?? newRecordId ?? crypto.randomUUID(),
    user_id: userId,
    ...input,
    created_at: existing?.created_at ?? now,
    updated_at: now,
  }
  const duplicates = await localPeople(userId)
  if (duplicates.some((person) => person.id !== personId
    && lower(person.full_name.trim()) === lower(row.full_name.trim())
    && (person.phone ?? '').replace(/\D/g, '') === (row.phone ?? '').replace(/\D/g, ''))) {
    throw new Error('A person with this name and phone number already exists.')
  }
  await saveLocal('people', row)
  return { id: row.id }
}

export async function deleteLocalPerson(userId: string, personId: string) {
  const transactions = await localTransactions(userId)
  if (transactions.some((transaction) => transaction.person_id === personId)) {
    throw new Error('This person has financial history and cannot be deleted. Their records have been kept.')
  }
  await removeLocal<PersonRow>('people', personId, userId)
}

export async function saveLocalTransaction(userId: string, input: FinancialTransactionInput, transactionId?: string, newRecordId?: string) {
  const [person, existing] = await Promise.all([
    readLocal<PersonRow>('people', input.person_id, userId),
    transactionId ? readLocal<TransactionRow>('transactions', transactionId, userId) : Promise.resolve(null),
  ])
  if (!person) throw new Error('This person is not available in the local database. Connect while online to load it first.')
  if (transactionId && !existing) throw new Error('This transaction is not available in the local database.')
  const paymentRows = await localPayments(userId)
  const paid = (paidByTransaction(paymentRows).get(transactionId ?? '') ?? 0)
  if (existing && cents(input.amount) < paid) throw new Error('The amount cannot be less than payments already recorded.')
  if (existing && existing.transaction_type !== input.transaction_type && paid > 0) throw new Error('A transaction with payment history cannot change its direction.')
  const now = new Date().toISOString()
  const row: TransactionRow = {
    id: transactionId ?? newRecordId ?? crypto.randomUUID(),
    user_id: userId,
    ...input,
    created_at: existing?.created_at ?? now,
    updated_at: now,
  }
  await saveLocal('transactions', row)
  return row.id
}

export async function deleteLocalTransaction(userId: string, transactionId: string) {
  const payments = await localPayments(userId)
  if (payments.some((payment) => payment.transaction_id === transactionId)) {
    throw new Error('This transaction has payment history and cannot be deleted. Its financial records have been kept.')
  }
  await removeLocal<TransactionRow>('transactions', transactionId, userId)
}

export async function recordLocalPayment(userId: string, transactionId: string, input: FinancialPaymentInput, idempotencyKey: string) {
  const transaction = await readLocal<TransactionRow>('transactions', transactionId, userId)
  if (!transaction) throw new Error('This transaction is not available in the local database.')
  if (input.payment_date < transaction.transaction_date) throw new Error('A payment date cannot be before the transaction date.')
  const payments = await localPayments(userId)
  const paid = paidByTransaction(payments).get(transactionId) ?? 0
  if (paid + cents(input.payment_amount) > cents(transaction.amount)) throw new Error('This payment is greater than the remaining balance.')
  if (payments.some((payment) => payment.idempotency_key === idempotencyKey)) {
    const duplicate = payments.find((payment) => payment.idempotency_key === idempotencyKey)
    if (duplicate) return duplicate.id
  }
  const now = new Date().toISOString()
  const date = input.payment_date.replaceAll('-', '')
  const row: PaymentRow = {
    id: idempotencyKey,
    user_id: userId,
    transaction_id: transactionId,
    payment_amount: money(cents(input.payment_amount)),
    payment_date: input.payment_date,
    payment_method: input.payment_method,
    reference_number: input.reference_number,
    receipt_number: `LOCAL-${date}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    idempotency_key: idempotencyKey,
    notes: input.notes,
    created_at: now,
  }
  await putLocalBatch([
    { storeName: 'payments', value: row },
    {
      storeName: 'payment_audit',
      value: {
        id: crypto.randomUUID(),
        payment_id: row.id,
        user_id: userId,
        actor_user_id: userId,
        action: 'insert',
        old_record: null,
        new_record: row,
        created_at: now,
      },
    },
  ])
  return row.id
}

export async function updateLocalPayment(userId: string, paymentId: string, input: FinancialPaymentInput) {
  const [payment, transaction] = await Promise.all([
    readLocal<PaymentRow>('payments', paymentId, userId),
    (async () => {
      const payments = await localPayments(userId)
      const selected = payments.find((item) => item.id === paymentId)
      return selected ? readLocal<TransactionRow>('transactions', selected.transaction_id, userId) : null
    })(),
  ])
  if (!payment || !transaction) throw new Error('This payment is not available in the local database.')
  if (input.payment_date < transaction.transaction_date) throw new Error('A payment date cannot be before the transaction date.')
  const payments = await localPayments(userId)
  const otherPaid = payments.filter((item) => item.id !== paymentId && item.transaction_id === payment.transaction_id)
    .reduce((sum, item) => sum + cents(item.payment_amount), 0)
  if (otherPaid + cents(input.payment_amount) > cents(transaction.amount)) throw new Error('This payment is greater than the remaining balance.')
  const updatedPayment: PaymentRow = { ...payment, ...input, payment_amount: money(cents(input.payment_amount)) }
  await putLocalBatch([
    { storeName: 'payments', value: updatedPayment },
    {
      storeName: 'payment_audit',
      value: {
        id: crypto.randomUUID(),
        payment_id: payment.id,
        user_id: userId,
        actor_user_id: userId,
        action: 'update',
        old_record: payment,
        new_record: updatedPayment,
        created_at: new Date().toISOString(),
      },
    },
  ])
  return paymentId
}

export async function deleteLocalPayment(userId: string, paymentId: string) {
  const payment = await readLocal<PaymentRow>('payments', paymentId, userId)
  if (!payment) throw new Error('This payment is not available in the local database.')
  const deletedAt = new Date().toISOString()
  await putLocalBatch([
    {
      storeName: 'payments',
      value: { ...payment, deleted_at: deletedAt, updated_at: deletedAt },
    },
    {
      storeName: 'payment_audit',
      value: {
        id: crypto.randomUUID(),
        payment_id: payment.id,
        user_id: userId,
        actor_user_id: userId,
        action: 'delete',
        old_record: payment,
        new_record: null,
        created_at: deletedAt,
      },
    },
  ])
}

export async function localReceipt(userId: string, paymentId: string) {
  const payment = await readLocal<PaymentRow>('payments', paymentId, userId)
  if (!payment) throw new Error('This payment receipt could not be found in your local database.')
  const [transaction, payments, people] = await Promise.all([
    readLocal<TransactionRow>('transactions', payment.transaction_id, userId),
    localPayments(userId),
    localPeople(userId),
  ])
  if (!transaction) throw new Error('The transaction for this receipt is not available offline.')
  const person = people.find((item) => item.id === transaction.person_id)
  if (!person) throw new Error('The person for this receipt is not available offline.')
  const allForTransaction = payments.filter((item) => item.transaction_id === transaction.id)
    .sort((a, b) => a.payment_date.localeCompare(b.payment_date) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
  const totalPaidAfter = allForTransaction.slice(0, allForTransaction.findIndex((item) => item.id === paymentId) + 1)
    .reduce((sum, item) => sum + cents(item.payment_amount), 0)
  return {
    id: payment.id,
    transaction_id: transaction.id,
    person_id: person.id,
    transaction_type: transaction.transaction_type,
    description: transaction.description,
    person_name: person.full_name,
    phone: person.phone,
    original_amount: Number(transaction.amount),
    payment_amount: Number(payment.payment_amount),
    payment_date: payment.payment_date,
    transaction_date: transaction.transaction_date,
    payment_method: payment.payment_method,
    reference_number: payment.reference_number,
    receipt_number: payment.receipt_number,
    notes: payment.notes,
    previous_paid: money(totalPaidAfter - cents(payment.payment_amount)),
    total_paid_after: money(totalPaidAfter),
    remaining_balance: money(Math.max(0, cents(transaction.amount) - totalPaidAfter)),
    created_at: payment.created_at,
  }
}

export function attachLocalMetadata<T extends { id: string; user_id: string; created_at?: string; updated_at?: string }>(value: T, syncStatus: SyncStatus = 'pending'): LocalRecord<T> {
  const now = new Date().toISOString()
  return {
    ...value,
    local_id: value.id,
    server_id: syncStatus === 'synced' ? value.id : null,
    sync_status: syncStatus,
    created_at: value.created_at ?? now,
    updated_at: value.updated_at ?? now,
    deleted_at: null,
    last_sync_attempt_at: null,
    synced_at: syncStatus === 'synced' ? now : null,
    retry_count: 0,
    last_sync_error: null,
    server_updated_at: syncStatus === 'synced' ? value.updated_at ?? now : null,
    sync_base: syncStatus === 'synced' ? { ...value } : null,
    conflict_record: null,
  }
}

export type CachedProfile = Profile
export type CachedReminder = ReminderRow
