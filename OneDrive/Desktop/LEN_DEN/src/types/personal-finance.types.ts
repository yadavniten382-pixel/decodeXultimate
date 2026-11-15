import type {
  PersonalFinanceBudget,
  PersonalFinanceEntry,
  PersonalFinanceEntryType,
  PersonalFinanceRecurrenceFrequency,
  PersonalFinanceRecurringRule,
  SavingsGoal,
  SavingsGoalContribution,
} from './database.types'

export type FinanceEntryInput = Omit<
  PersonalFinanceEntry,
  'id' | 'user_id' | 'created_at' | 'updated_at' | 'idempotency_key' | 'recurring_rule_id' | 'occurrence_date'
> & {
  frequency: PersonalFinanceRecurrenceFrequency | null
  ends_on: string | null
}

export type FinanceEntryFilters = {
  search: string
  category: string
  dateFrom: string
  dateTo: string
  sort: 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc' | 'title_asc'
}

export type FinanceData = {
  entries: PersonalFinanceEntry[]
  recurringRules: PersonalFinanceRecurringRule[]
  budgets: PersonalFinanceBudget[]
  goals: SavingsGoal[]
  contributions: SavingsGoalContribution[]
}

export type FinanceRecordKind = PersonalFinanceEntryType
