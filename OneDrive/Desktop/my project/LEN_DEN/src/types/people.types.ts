import type { TransactionType } from './database.types'

export type PersonInput = {
  full_name: string
  phone: string
  address: string | null
  notes: string | null
}

export type PersonSummary = Omit<PersonInput, 'phone'> & {
  phone: string | null
  id: string
  user_id: string
  created_at: string
  updated_at: string
  total_lent: number
  total_borrowed: number
  total_received: number
  total_paid: number
  remaining_receivable: number
  remaining_payable: number
  last_transaction_date: string | null
  total_count: number
}

export type PeopleActivityFilter = 'all' | 'lent' | 'borrowed'
export type PeopleSort = 'alphabetical' | 'outstanding'

export type PeopleDashboardSummary = {
  totalPeople: number
  peopleWithReceivable: number
  peopleWithPayable: number
  recentlyAdded: Array<{
    id: string
    full_name: string
    phone: string | null
    created_at: string
  }>
}

export type PersonTransaction = {
  id: string
  transaction_type: TransactionType
  amount: number
  description: string
  transaction_date: string
  due_date: string | null
  notes: string | null
  created_at: string
}

export type PersonPayment = {
  id: string
  transaction_id: string
  person_id?: string
  transaction_type: TransactionType
  description: string
  person_name?: string
  phone?: string | null
  original_amount?: number
  payment_amount: number
  payment_date: string
  payment_method: string
  reference_number?: string | null
  receipt_number?: string
  notes: string | null
  previous_paid?: number
  total_paid_after?: number
  remaining_balance?: number
  created_at: string
  total_count: number
}

export type PaginatedRows<T> = {
  rows: T[]
  totalCount: number
}
