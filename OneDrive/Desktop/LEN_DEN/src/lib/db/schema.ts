export const DATABASE_NAME = 'len-den-local'
export const DATABASE_VERSION = 5

export const STORE_NAMES = [
  'profiles',
  'people',
  'transactions',
  'payments',
  'payment_audit',
  'reminders',
  'message_history',
  'user_settings',
  'reminder_rules',
  'person_reminder_preferences',
  'transaction_reminder_preferences',
  'personal_finance_entries',
  'personal_finance_recurring_rules',
  'personal_finance_budgets',
  'savings_goals',
  'savings_goal_contributions',
] as const

export type StoreName = typeof STORE_NAMES[number]

export type SyncStatus = 'synced' | 'pending' | 'syncing' | 'failed' | 'conflict'

export type LocalMetadata = {
  local_id: string
  server_id: string | null
  sync_status: SyncStatus
  created_at: string
  updated_at: string
  deleted_at: string | null
  last_sync_attempt_at: string | null
  synced_at: string | null
  retry_count: number
  last_sync_error: string | null
  server_updated_at: string | null
  sync_base: Record<string, unknown> | null
  conflict_record: Record<string, unknown> | null
}

export type LocalRecord<T extends { id: string; user_id: string }> = T & LocalMetadata
