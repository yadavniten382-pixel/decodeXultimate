import type { TransactionType } from './database.types'

export type ManagedTransactionStatus = 'pending' | 'partially_paid' | 'completed' | 'overdue'
export type TransactionStatusFilter = 'all' | ManagedTransactionStatus
export type TransactionSort = 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc' | 'due_asc' | 'name_asc'

export type ManagedTransaction = {
  id: string
  user_id: string
  person_id: string
  transaction_type: TransactionType
  amount: number
  description: string
  transaction_date: string
  due_date: string | null
  notes: string | null
  created_at: string
  person_name: string
  phone: string | null
  amount_repaid: number
  remaining_balance: number
  status: ManagedTransactionStatus
  total_count: number
}

export type FinancialPerson = {
  id: string
  full_name: string
  phone: string | null
}

export type FinancialTransactionInput = {
  person_id: string
  transaction_type: TransactionType
  amount: number
  description: string
  transaction_date: string
  due_date: string | null
  notes: string | null
}

export type FinancialPayment = {
  id: string
  transaction_id: string
  reference_number: string | null
  receipt_number: string
  payment_amount: number
  payment_date: string
  payment_method: string
  notes: string | null
  created_at: string
}

export type FinancialPaymentInput = {
  payment_amount: number
  payment_date: string
  payment_method: string
  reference_number: string | null
  notes: string | null
}

export type PaymentHistoryRecord = {
  id: string
  transaction_id: string
  person_id: string
  transaction_type: TransactionType
  description: string
  person_name: string
  phone: string | null
  original_amount: number
  payment_amount: number
  payment_date: string
  transaction_date: string
  payment_method: string
  reference_number: string | null
  receipt_number: string
  notes: string | null
  previous_paid: number
  total_paid_after: number
  remaining_balance: number
  created_at: string
  total_count: number
}

export type PaymentHistoryFilters = {
  search: string
  dateFrom: string
  dateTo: string
  paymentMethod: string
  sort: 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc'
}

export type TransactionFilters = {
  status: TransactionStatusFilter
  search: string
  dateFrom: string
  dateTo: string
  personId: string
  amountMin: string
  amountMax: string
  sort: TransactionSort
}

export type TransactionSummary = {
  totalAmount: number
  totalRepaid: number
  totalOutstanding: number
  transactionCount: number
  overdueCount: number
}

export type PaginatedTransactions = {
  rows: ManagedTransaction[]
  totalCount: number
}
