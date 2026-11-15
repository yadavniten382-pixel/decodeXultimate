import { requireSupabase } from '../lib/supabase'
import type {
  FinancialPaymentInput,
  FinancialPerson,
  FinancialTransactionInput,
  ManagedTransaction,
  PaginatedTransactions,
  PaymentHistoryFilters,
  PaymentHistoryRecord,
  TransactionFilters,
  TransactionSummary,
} from '../types/financial.types'
import type { TransactionType } from '../types/database.types'
import type { StoreName } from '../lib/db/schema'
import {
  cacheRemote,
  deleteLocalPayment,
  deleteLocalTransaction,
  getLocalTransactionSummary,
  hasPendingLocalChanges,
  isNetworkFailure,
  listLocalFinancialPeople,
  listLocalManagedTransactions,
  listLocalPayments,
  localReceipt,
  recordLocalPayment,
  readLocalForOnline,
  removeLocal,
  saveLocal,
  saveLocalTransaction,
  updateLocalPayment,
} from './local/offline.local'

const PAGE_SIZE = 25
const MAX_AMOUNT = 9_999_999_999.99
const LOCAL_FINANCIAL_STORES: StoreName[] = ['people', 'transactions', 'payments', 'payment_audit']

function hasMoreThanTwoDecimals(amount: number) {
  return Math.abs(Math.round(amount * 100) - amount * 100) > 1e-7
}

function isValidDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function validateTransaction(input: FinancialTransactionInput): FinancialTransactionInput {
  const description = input.description.trim()
  const notes = input.notes?.trim() || null
  if (!input.person_id) throw new Error('Choose a person for this transaction.')
  if (!Number.isFinite(input.amount) || input.amount <= 0 || input.amount > MAX_AMOUNT || hasMoreThanTwoDecimals(input.amount)) {
    throw new Error('Enter an amount from 0.01 to 9,999,999,999.99 with at most two decimal places.')
  }
  if (!description) throw new Error('Enter a transaction description.')
  if (description.length > 200) throw new Error('Description must be 200 characters or fewer.')
  if (!isValidDate(input.transaction_date)) throw new Error('Choose a valid transaction date.')
  if (input.due_date && !isValidDate(input.due_date)) throw new Error('Choose a valid due date.')
  if (input.due_date && input.due_date < input.transaction_date) {
    throw new Error('The due date cannot be before the transaction date.')
  }
  if ((notes?.length ?? 0) > 2000) throw new Error('Notes must be 2,000 characters or fewer.')

  return { ...input, description, notes }
}

function validatePayment(input: FinancialPaymentInput) {
  const method = input.payment_method.trim()
  const notes = input.notes?.trim() || null
  if (!Number.isFinite(input.payment_amount) || input.payment_amount <= 0 || input.payment_amount > MAX_AMOUNT || hasMoreThanTwoDecimals(input.payment_amount)) {
    throw new Error('Enter a payment from 0.01 to 9,999,999,999.99 with at most two decimal places.')
  }
  if (!isValidDate(input.payment_date)) throw new Error('Choose a valid payment date.')
  if (!method) throw new Error('Enter a payment method.')
  if (method.length > 80) throw new Error('Payment method must be 80 characters or fewer.')
  if ((notes?.length ?? 0) > 2000) throw new Error('Notes must be 2,000 characters or fewer.')
  const referenceNumber = input.reference_number?.trim() || null
  if ((referenceNumber?.length ?? 0) > 120) throw new Error('Reference number must be 120 characters or fewer.')
  if (!['Cash', 'Bank Transfer', 'eSewa', 'Khalti', 'Other'].includes(method)) {
    throw new Error('Choose a supported payment method.')
  }
  return { ...input, payment_method: method, reference_number: referenceNumber, notes }
}

export async function listFinancialPeople(userId: string): Promise<FinancialPerson[]> {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, LOCAL_FINANCIAL_STORES)) {
    return listLocalFinancialPeople(userId)
  }
  const supabase = requireSupabase()
  const people: FinancialPerson[] = []
  const pageSize = 500
  let start = 0

  while (true) {
    const { data, error } = await supabase
      .from('people')
      .select('*')
      .eq('user_id', userId)
      .order('full_name', { ascending: true })
      .range(start, start + pageSize - 1)

    if (error) {
      if (isNetworkFailure(error)) return listLocalFinancialPeople(userId)
      throw error
    }
    const rows = data ?? []
    people.push(...rows)
    await cacheRemote('people', userId, rows)
    if (rows.length < pageSize) return people
    start += pageSize
  }
}

export async function listManagedTransactions(
  userId: string,
  type: TransactionType | null,
  filters: TransactionFilters,
  page: number,
  pageSize = PAGE_SIZE,
): Promise<PaginatedTransactions> {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, LOCAL_FINANCIAL_STORES)) {
    return listLocalManagedTransactions(userId, type, filters, page, pageSize)
  }
  try {
  const { data, error } = await requireSupabase().rpc('get_managed_transactions', {
    p_type: type,
    p_status: filters.status,
    p_search: filters.search.trim(),
    p_date_from: filters.dateFrom || null,
    p_date_to: filters.dateTo || null,
    p_person_id: filters.personId || null,
    p_amount_min: filters.amountMin === '' ? null : Number(filters.amountMin),
    p_amount_max: filters.amountMax === '' ? null : Number(filters.amountMax),
    p_sort: filters.sort,
    p_page: page,
    p_page_size: pageSize,
  })

  if (error) throw error
  const rows = (data ?? []) as ManagedTransaction[]
  await cacheRemote('transactions', userId, rows)
  return { rows, totalCount: rows[0]?.total_count ?? 0 }
  } catch (error) {
    if (isNetworkFailure(error)) return listLocalManagedTransactions(userId, type, filters, page, pageSize)
    throw error
  }
}

export async function getTransactionSummary(userId: string, type: TransactionType): Promise<TransactionSummary> {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, LOCAL_FINANCIAL_STORES)) {
    return getLocalTransactionSummary(userId, type)
  }
  try {
  const { data, error } = await requireSupabase().rpc('get_transaction_management_summary', { p_type: type })
  if (error) throw error
  const summary = data?.[0]
  if (!summary) throw new Error('The transaction summary could not be loaded.')

  return {
    totalAmount: summary.total_amount,
    totalRepaid: summary.total_repaid,
    totalOutstanding: summary.total_outstanding,
    transactionCount: summary.transaction_count,
    overdueCount: summary.overdue_count,
  }
  } catch (error) {
    if (isNetworkFailure(error)) return getLocalTransactionSummary(userId, type)
    throw error
  }
}

export async function getFinancialDashboardSummary(userId: string) {
  const [lent, borrowed] = await Promise.all([
    getTransactionSummary(userId, 'lent'),
    getTransactionSummary(userId, 'borrowed'),
  ])
  return { lent, borrowed }
}

export async function listOpenFinancialTransactions(type: TransactionType, userId: string): Promise<ManagedTransaction[]> {
  const filters: TransactionFilters = {
    status: 'all',
    search: '',
    dateFrom: '',
    dateTo: '',
    personId: '',
    amountMin: '',
    amountMax: '',
    sort: 'date_desc',
  }
  const openTransactions: ManagedTransaction[] = []
  let page = 1
  let totalCount = 0

  do {
    const result = await listManagedTransactions(userId, type, filters, page, 100)
    totalCount = result.totalCount
    openTransactions.push(...result.rows.filter((transaction) => transaction.remaining_balance > 0))
    page += 1
  } while (openTransactions.length < totalCount && (page - 1) * 100 < totalCount)

  return openTransactions
}
export async function saveFinancialTransaction(
  input: FinancialTransactionInput,
  userId: string,
  transactionId?: string,
) {
  const validInput = validateTransaction(input)
  const newRecordId = transactionId ?? crypto.randomUUID()
  if (!navigator.onLine) return saveLocalTransaction(userId, validInput, transactionId)
  if (transactionId) {
    const cached = await readLocalForOnline('transactions', transactionId, userId)
    if (cached?.sync_status === 'pending' && cached.server_id === null) {
      return saveLocalTransaction(userId, validInput, transactionId)
    }
  }
  try {
    const supabase = requireSupabase()

    if (transactionId) {
      const { data, error } = await supabase
        .from('transactions')
        .update(validInput)
        .eq('id', transactionId)
        .eq('user_id', userId)
        .eq('transaction_type', input.transaction_type)
        .select('*')
        .maybeSingle()
      if (error) throw error
      if (!data) throw new Error('This transaction could not be found in your account.')
      await cacheRemote('transactions', userId, [data])
      await saveLocal('transactions', data, 'synced')
      return data.id
    }

    const { data, error } = await supabase
      .from('transactions')
      .insert({ ...validInput, id: newRecordId, user_id: userId })
      .select('*')
      .single()
    if (error) throw error
    await cacheRemote('transactions', userId, [data])
    return data.id
  } catch (error) {
    if (isNetworkFailure(error)) return saveLocalTransaction(userId, validInput, transactionId, newRecordId)
    throw error
  }
}

export async function deleteFinancialTransaction(transactionId: string, userId: string) {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, LOCAL_FINANCIAL_STORES)) {
    return deleteLocalTransaction(userId, transactionId)
  }
  const supabase = requireSupabase()
  const { count, error: paymentCountError } = await supabase
    .from('payments')
    .select('id', { count: 'exact', head: true })
    .eq('transaction_id', transactionId)
    .eq('user_id', userId)

  if (paymentCountError) throw paymentCountError
  if (count && count > 0) {
    throw new Error('This transaction has payment history and cannot be deleted. Its financial records have been kept.')
  }

  const { data, error } = await supabase.rpc('delete_sync_record', {
    p_table_name: 'transactions',
    p_record_id: transactionId,
  })

  if (error?.code === '23503' || error?.message.includes('payment history')) {
    throw new Error('This transaction has payment history and cannot be deleted. Its financial records have been kept.')
  }
  if (error) throw error
  if (!data) throw new Error('This transaction could not be found in your account.')
  if (await readLocalForOnline('transactions', transactionId, userId)) {
    await removeLocal('transactions', transactionId, userId, 'synced')
  }
}

export async function recordFinancialPayment(
  transactionId: string,
  input: FinancialPaymentInput,
  idempotencyKey: string,
  userId: string,
) {
  const validInput = validatePayment(input)
  if (!navigator.onLine) return recordLocalPayment(userId, transactionId, validInput, idempotencyKey)
  const cachedTransaction = await readLocalForOnline('transactions', transactionId, userId)
  if (cachedTransaction?.sync_status === 'pending') {
    return recordLocalPayment(userId, transactionId, validInput, idempotencyKey)
  }
  let data: string | null
  try {
    const result = await requireSupabase().rpc('create_payment_with_id', {
      p_payment_id: idempotencyKey,
      p_transaction_id: transactionId,
      p_payment_amount: validInput.payment_amount,
      p_payment_date: validInput.payment_date,
      p_payment_method: validInput.payment_method,
      p_reference_number: validInput.reference_number,
      p_notes: validInput.notes,
      p_idempotency_key: idempotencyKey,
    })
    if (result.error) {
      if (isNetworkFailure(result.error)) return recordLocalPayment(userId, transactionId, validInput, idempotencyKey)
      throw result.error
    }
    data = result.data
  } catch (error) {
    if (isNetworkFailure(error)) return recordLocalPayment(userId, transactionId, validInput, idempotencyKey)
    throw error
  }
  if (!data) throw new Error('The payment was accepted, but no payment reference was returned.')
  const { data: payment, error: paymentError } = await requireSupabase()
    .from('payments').select('*').eq('id', data).eq('user_id', userId).maybeSingle()
  if (paymentError) {
    if (isNetworkFailure(paymentError)) {
      throw new Error('The payment was recorded in your account, but its local details could not be refreshed. Reconnect and retry; the request is protected against duplicate payments.')
    }
    throw paymentError
  }
  if (payment) await cacheRemote('payments', userId, [payment])
  return data
}

export async function updateFinancialPayment(paymentId: string, input: FinancialPaymentInput, userId: string) {
  const validInput = validatePayment(input)
  if (!navigator.onLine) return updateLocalPayment(userId, paymentId, validInput)
  const cachedPayment = await readLocalForOnline('payments', paymentId, userId)
  if (cachedPayment?.sync_status === 'pending') return updateLocalPayment(userId, paymentId, validInput)
  try {
    const { data, error } = await requireSupabase().rpc('update_payment', {
      p_payment_id: paymentId,
      p_payment_amount: validInput.payment_amount,
      p_payment_date: validInput.payment_date,
      p_payment_method: validInput.payment_method,
      p_reference_number: validInput.reference_number,
      p_notes: validInput.notes,
    })
    if (error) throw error
    const { data: payment, error: paymentError } = await requireSupabase()
      .from('payments').select('*').eq('id', data).eq('user_id', userId).maybeSingle()
    if (paymentError) throw paymentError
    if (payment) await cacheRemote('payments', userId, [payment])
    return data
  } catch (error) {
    if (isNetworkFailure(error)) return updateLocalPayment(userId, paymentId, validInput)
    throw error
  }
}

export async function deleteFinancialPayment(paymentId: string, userId: string) {
  if (!navigator.onLine) return deleteLocalPayment(userId, paymentId)
  const cachedPayment = await readLocalForOnline('payments', paymentId, userId)
  if (cachedPayment?.sync_status === 'pending') return deleteLocalPayment(userId, paymentId)
  try {
    const { data, error } = await requireSupabase().rpc('delete_sync_record', {
      p_table_name: 'payments',
      p_record_id: paymentId,
    })
    if (error) throw error
    if (await readLocalForOnline('payments', paymentId, userId)) {
      await removeLocal('payments', paymentId, userId, 'synced')
    }
    return data
  } catch (error) {
    if (isNetworkFailure(error)) return deleteLocalPayment(userId, paymentId)
    throw error
  }
}

export async function getFinancialPaymentReceipt(paymentId: string, userId: string): Promise<Omit<PaymentHistoryRecord, 'total_count'>> {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, LOCAL_FINANCIAL_STORES)) {
    return localReceipt(userId, paymentId)
  }
  const { data, error } = await requireSupabase().rpc('get_payment_receipt', { p_payment_id: paymentId })
  if (error) throw error
  const receipt = data?.[0]
  if (!receipt) throw new Error('This payment receipt could not be found in your account.')
  const { data: payment, error: paymentError } = await requireSupabase().from('payments').select('*').eq('id', paymentId).eq('user_id', userId).maybeSingle()
  if (paymentError) throw paymentError
  if (payment) await cacheRemote('payments', userId, [payment])
  return receipt
}

export async function listPaymentHistory(
  filters: PaymentHistoryFilters,
  options: { userId: string; personId?: string; transactionId?: string; pageSize?: number; maxRows?: number },
): Promise<PaymentHistoryRecord[]> {
  if (!navigator.onLine || await hasPendingLocalChanges(options.userId, LOCAL_FINANCIAL_STORES)) {
    return listLocalPayments(options.userId, filters, options)
  }
  const supabase = requireSupabase()
  const pageSize = Math.min(options.maxRows ?? options.pageSize ?? 100, 100)
  const payments: PaymentHistoryRecord[] = []
  let page = 1
  let totalCount = 0

  do {
    const { data, error } = await supabase.rpc('get_payment_history', {
      p_person_id: options.personId ?? null,
      p_transaction_id: options.transactionId ?? null,
      p_search: filters.search.trim(),
      p_date_from: filters.dateFrom || null,
      p_date_to: filters.dateTo || null,
      p_payment_method: filters.paymentMethod || null,
      p_sort: filters.sort,
      p_page: page,
      p_page_size: pageSize,
    })
    if (error) {
      if (isNetworkFailure(error)) return listLocalPayments(options.userId, filters, options)
      throw error
    }
    const rows = data ?? []
    totalCount = rows[0]?.total_count ?? 0
    payments.push(...rows)
    page += 1
  } while (!options.maxRows && payments.length < totalCount)

  if (payments.length) {
    const cached = await requireSupabase().from('payments').select('*').eq('user_id', options.userId).order('id').range(0, 999)
    if (cached.error && !isNetworkFailure(cached.error)) throw cached.error
    if (cached.data) await cacheRemote('payments', options.userId, cached.data)
  }
  return payments
}
