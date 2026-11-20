import { confirmSyncSuccess, getLocal, getSyncCounts, listSyncQueue, markLocalRecordDeletedFromServer, recoverInterruptedSync, resolveSyncConflict, syncSnapshotsEqual, updateSyncMetadata, type SyncQueueEntry } from '../../lib/db/database'
import type { StoreName } from '../../lib/db/schema'
import { attachSyncAbortSignal, clearSyncAbortSignals, requireSupabase } from '../../lib/supabase'
import type { Database, Json } from '../../types/database.types'
import { initializeLocalData } from '../local/initialize-local-data'

const MAX_RETRIES = 5
const MAX_ERROR_LENGTH = 500
const FULL_PULL_INTERVAL = 5 * 60_000
const RECONCILE_KEY_PREFIX = 'len-den-last-reconcile:'
const LAST_SUCCESS_KEY_PREFIX = 'len-den-last-success:'

type TableRows = Database['public']['Tables']
type SyncTable = Exclude<StoreName, 'payment_audit'>
type UpdateRow<K extends SyncTable> = K extends 'message_history' ? Record<never, never> : TableRows[K]['Update']
type InsertPayload = {
  [K in SyncTable]: { table: K; insert: TableRows[K]['Insert']; update: UpdateRow<K> }
}[SyncTable]

function makePayload<K extends SyncTable>(
  table: K,
  insert: TableRows[K]['Insert'],
  update: UpdateRow<K>,
): Extract<InsertPayload, { table: K }> {
  return { table, insert, update } as Extract<InsertPayload, { table: K }>
}

export type SyncPhase = 'idle' | 'offline' | 'syncing' | 'synced' | 'pending' | 'failed'
export type SyncViewState = {
  userId: string
  phase: SyncPhase
  pending: number
  failed: number
  conflicts: number
  lastSuccessfulSync: string | null
  error: string | null
}

class SyncConflictError extends Error {}

const activeRuns = new Map<string, Promise<void>>()
const controllers = new Map<string, AbortController>()
const retryTimers = new Map<string, number>()

function emitState(state: SyncViewState) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<SyncViewState>('len-den-sync-state', { detail: state }))
  }
}

function localStorageKey(userId: string) {
  return `${LAST_SUCCESS_KEY_PREFIX}${userId}`
}

function getLastSuccessfulSync(userId: string) {
  try {
    return window.localStorage.getItem(localStorageKey(userId))
  } catch (error) {
    console.error('LEN_DEN could not read the last sync timestamp.', error)
    return null
  }
}

function setLastSuccessfulSync(userId: string, value: string) {
  try {
    window.localStorage.setItem(localStorageKey(userId), value)
  } catch (error) {
    console.error('LEN_DEN could not persist the last sync timestamp.', error)
  }
}

function errorText(error: unknown) {
  return (error instanceof Error ? error.message : 'Synchronization failed. Please try again.')
    .slice(0, MAX_ERROR_LENGTH)
}

function errorCode(error: unknown) {
  if (typeof error !== 'object' || error === null) return ''
  const possibleCode = 'code' in error ? error.code : ''
  return typeof possibleCode === 'string' ? possibleCode : ''
}

function isConflict(error: unknown) {
  return error instanceof SyncConflictError || /sync_conflict|changed on another device|already used/i.test(errorText(error))
}

function isPermanentFailure(error: unknown) {
  const code = errorCode(error)
  const text = errorText(error).toLowerCase()
  return /^(22|23|28|42|42501|PGRST)/.test(code)
    || /row-level security|permission denied|not found in your account|could not be found|invalid input|must be |cannot be |exceeds the remaining|must be linked|cannot be deleted|cannot change|related .* record is not available/i.test(text)
}

function matchesPayload(remote: Record<string, unknown>, payload: Record<string, unknown>, table: SyncTable) {
  const recurringOccurrenceMatches = table === 'personal_finance_entries'
    && typeof payload.recurring_rule_id === 'string'
    && payload.recurring_rule_id === remote.recurring_rule_id
    && payload.occurrence_date === remote.occurrence_date
  return Object.entries(payload).every(([key, value]) => (
    key === 'updated_at' || key === 'created_at' || (key === 'receipt_number' && table === 'payments')
      || (recurringOccurrenceMatches && (key === 'id' || key === 'idempotency_key'))
      || (key === 'id' && table === 'message_history' && remote.idempotency_key === payload.idempotency_key)
      || remote[key] === value
  ))
}

function stringField(record: Record<string, unknown>, key: string) {
  const value = record[key]
  if (typeof value !== 'string' || value.length === 0) throw new Error(`The local ${key} value is missing or invalid.`)
  return value
}

function nullableStringField(record: Record<string, unknown>, key: string) {
  const value = record[key]
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') throw new Error(`The local ${key} value is invalid.`)
  return value
}

function numberField(record: Record<string, unknown>, key: string) {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`The local ${key} value is invalid.`)
  return value
}

function booleanField(record: Record<string, unknown>, key: string) {
  const value = record[key]
  if (typeof value !== 'boolean') throw new Error(`The local ${key} value is invalid.`)
  return value
}

function enumField<T extends string>(record: Record<string, unknown>, key: string, values: readonly T[]): T {
  const value = record[key]
  if (typeof value !== 'string' || !values.includes(value as T)) throw new Error(`The local ${key} value is invalid.`)
  return value as T
}

function buildPayload(entry: SyncQueueEntry): InsertPayload {
  const { storeName, record } = entry
  const row = record as Record<string, unknown>
  const id = stringField(row, 'id')
  const userId = stringField(row, 'user_id')
  switch (storeName) {
    case 'profiles':
      return makePayload('profiles',
        {
          id,
          full_name: stringField(row, 'full_name'),
          phone: nullableStringField(row, 'phone'),
          avatar_url: nullableStringField(row, 'avatar_url'),
          created_at: stringField(row, 'created_at'),
          updated_at: stringField(row, 'updated_at'),
        },
        {
          full_name: stringField(row, 'full_name'),
          phone: nullableStringField(row, 'phone'),
          avatar_url: nullableStringField(row, 'avatar_url'),
          updated_at: stringField(row, 'updated_at'),
        },
      )
    case 'user_settings':
      return makePayload('user_settings',
        {
          id,
          user_id: userId,
          currency: stringField(row, 'currency'),
          language: stringField(row, 'language'),
          timezone: stringField(row, 'timezone'),
          created_at: stringField(row, 'created_at'),
          updated_at: stringField(row, 'updated_at'),
        },
        {
          currency: stringField(row, 'currency'),
          language: stringField(row, 'language'),
          timezone: stringField(row, 'timezone'),
          updated_at: stringField(row, 'updated_at'),
        },
      )
    case 'people':
      return makePayload('people',
        {
          id,
          user_id: userId,
          full_name: stringField(row, 'full_name'),
          phone: nullableStringField(row, 'phone'),
          address: nullableStringField(row, 'address'),
          notes: nullableStringField(row, 'notes'),
          created_at: stringField(row, 'created_at'),
          updated_at: stringField(row, 'updated_at'),
        },
        {
          full_name: stringField(row, 'full_name'),
          phone: nullableStringField(row, 'phone'),
          address: nullableStringField(row, 'address'),
          notes: nullableStringField(row, 'notes'),
          updated_at: stringField(row, 'updated_at'),
        },
      )
    case 'transactions':
      return makePayload('transactions',
        {
          id,
          user_id: userId,
          person_id: stringField(row, 'person_id'),
          transaction_type: enumField(row, 'transaction_type', ['lent', 'borrowed'] as const),
          amount: numberField(row, 'amount'),
          description: stringField(row, 'description'),
          transaction_date: stringField(row, 'transaction_date'),
          due_date: nullableStringField(row, 'due_date'),
          notes: nullableStringField(row, 'notes'),
          created_at: stringField(row, 'created_at'),
          updated_at: stringField(row, 'updated_at'),
        },
        {
          person_id: stringField(row, 'person_id'),
          transaction_type: enumField(row, 'transaction_type', ['lent', 'borrowed'] as const),
          amount: numberField(row, 'amount'),
          description: stringField(row, 'description'),
          transaction_date: stringField(row, 'transaction_date'),
          due_date: nullableStringField(row, 'due_date'),
          notes: nullableStringField(row, 'notes'),
          updated_at: stringField(row, 'updated_at'),
        },
      )
    case 'payments':
      return makePayload('payments',
        {
          id,
          user_id: userId,
          transaction_id: stringField(row, 'transaction_id'),
          payment_amount: numberField(row, 'payment_amount'),
          payment_date: stringField(row, 'payment_date'),
          payment_method: stringField(row, 'payment_method'),
          reference_number: nullableStringField(row, 'reference_number'),
          receipt_number: stringField(row, 'receipt_number'),
          idempotency_key: stringField(row, 'idempotency_key'),
          notes: nullableStringField(row, 'notes'),
          created_at: stringField(row, 'created_at'),
        },
        {
          payment_amount: numberField(row, 'payment_amount'),
          payment_date: stringField(row, 'payment_date'),
          payment_method: stringField(row, 'payment_method'),
          reference_number: nullableStringField(row, 'reference_number'),
          notes: nullableStringField(row, 'notes'),
        },
      )
    case 'reminder_rules':
      return makePayload('reminder_rules',
        {
          id,
          user_id: userId,
          days_from_due: numberField(row, 'days_from_due'),
          reminder_time: stringField(row, 'reminder_time'),
          timezone: stringField(row, 'timezone'),
          language: enumField(row, 'language', ['en', 'ne'] as const),
          channel: enumField(row, 'channel', ['whatsapp', 'manual_whatsapp'] as const),
          enabled: booleanField(row, 'enabled'),
          created_at: stringField(row, 'created_at'),
          updated_at: stringField(row, 'updated_at'),
        },
        {
          days_from_due: numberField(row, 'days_from_due'),
          reminder_time: stringField(row, 'reminder_time'),
          timezone: stringField(row, 'timezone'),
          language: enumField(row, 'language', ['en', 'ne'] as const),
          channel: enumField(row, 'channel', ['whatsapp', 'manual_whatsapp'] as const),
          enabled: booleanField(row, 'enabled'),
          updated_at: stringField(row, 'updated_at'),
        },
      )
    case 'person_reminder_preferences':
      return makePayload('person_reminder_preferences',
        {
          user_id: userId,
          person_id: stringField(row, 'person_id'),
          whatsapp_opted_out: booleanField(row, 'whatsapp_opted_out'),
          automatic_reminders_enabled: booleanField(row, 'automatic_reminders_enabled'),
          updated_at: stringField(row, 'updated_at'),
        },
        {
          whatsapp_opted_out: booleanField(row, 'whatsapp_opted_out'),
          automatic_reminders_enabled: booleanField(row, 'automatic_reminders_enabled'),
          updated_at: stringField(row, 'updated_at'),
        },
      )
    case 'transaction_reminder_preferences':
      return makePayload('transaction_reminder_preferences',
        {
          user_id: userId,
          transaction_id: stringField(row, 'transaction_id'),
          automatic_reminders_enabled: booleanField(row, 'automatic_reminders_enabled'),
          updated_at: stringField(row, 'updated_at'),
        },
        {
          automatic_reminders_enabled: booleanField(row, 'automatic_reminders_enabled'),
          updated_at: stringField(row, 'updated_at'),
        },
      )
    case 'reminders':
      return makePayload('reminders',
        {
          id,
          user_id: userId,
          person_id: stringField(row, 'person_id'),
          transaction_id: stringField(row, 'transaction_id'),
          reminder_date: stringField(row, 'reminder_date'),
          reminder_time: stringField(row, 'reminder_time'),
          timezone: stringField(row, 'timezone'),
          scheduled_at: stringField(row, 'scheduled_at'),
          channel: enumField(row, 'channel', ['whatsapp', 'manual_whatsapp'] as const),
          language: enumField(row, 'language', ['en', 'ne'] as const),
          delivery_status: enumField(row, 'delivery_status', ['scheduled', 'queued', 'sent', 'delivered', 'read', 'failed', 'manual_initiated', 'cancelled'] as const),
          attempt_count: numberField(row, 'attempt_count'),
          last_attempt_at: nullableStringField(row, 'last_attempt_at'),
          last_error: nullableStringField(row, 'last_error'),
          sent_at: nullableStringField(row, 'sent_at'),
          rule_id: nullableStringField(row, 'rule_id'),
          idempotency_key: stringField(row, 'idempotency_key'),
          message: stringField(row, 'message'),
          notes: nullableStringField(row, 'notes'),
          status: enumField(row, 'status', ['pending', 'processing', 'sent', 'completed', 'failed', 'cancelled'] as const),
          created_at: stringField(row, 'created_at'),
          updated_at: stringField(row, 'updated_at'),
        },
        {
          person_id: stringField(row, 'person_id'),
          transaction_id: stringField(row, 'transaction_id'),
          reminder_date: stringField(row, 'reminder_date'),
          reminder_time: stringField(row, 'reminder_time'),
          timezone: stringField(row, 'timezone'),
          scheduled_at: stringField(row, 'scheduled_at'),
          channel: enumField(row, 'channel', ['whatsapp', 'manual_whatsapp'] as const),
          language: enumField(row, 'language', ['en', 'ne'] as const),
          delivery_status: enumField(row, 'delivery_status', ['scheduled', 'queued', 'sent', 'delivered', 'read', 'failed', 'manual_initiated', 'cancelled'] as const),
          attempt_count: numberField(row, 'attempt_count'),
          last_attempt_at: nullableStringField(row, 'last_attempt_at'),
          last_error: nullableStringField(row, 'last_error'),
          sent_at: nullableStringField(row, 'sent_at'),
          rule_id: nullableStringField(row, 'rule_id'),
          message: stringField(row, 'message'),
          notes: nullableStringField(row, 'notes'),
          status: enumField(row, 'status', ['pending', 'processing', 'sent', 'completed', 'failed', 'cancelled'] as const),
          updated_at: stringField(row, 'updated_at'),
        },
      )
    case 'message_history':
      return makePayload('message_history',
        {
          id,
          user_id: userId,
          person_id: stringField(row, 'person_id'),
          transaction_id: nullableStringField(row, 'transaction_id'),
          payment_id: nullableStringField(row, 'payment_id'),
          reminder_id: nullableStringField(row, 'reminder_id'),
          message_type: enumField(row, 'message_type', ['money_lent', 'money_borrowed', 'payment_received', 'payment_paid', 'upcoming_reminder', 'overdue_reminder']),
          message_content: stringField(row, 'message_content'),
          recipient_phone: stringField(row, 'recipient_phone'),
          delivery_status: enumField(row, 'delivery_status', ['draft', 'scheduled', 'queued', 'sent', 'delivered', 'read', 'failed', 'cancelled', 'manual_initiated'] as const),
          api_message_id: nullableStringField(row, 'api_message_id'),
          failure_reason: nullableStringField(row, 'failure_reason'),
          attempt_count: numberField(row, 'attempt_count'),
          idempotency_key: stringField(row, 'idempotency_key'),
          sent_at: nullableStringField(row, 'sent_at'),
          delivered_at: nullableStringField(row, 'delivered_at'),
          read_at: nullableStringField(row, 'read_at'),
          created_at: stringField(row, 'created_at'),
        },
        {},
      )
    case 'personal_finance_entries':
      return makePayload('personal_finance_entries',
        {
          id,
          user_id: userId,
          entry_type: enumField(row, 'entry_type', ['income', 'expense'] as const),
          title: stringField(row, 'title'),
          source: nullableStringField(row, 'source'),
          amount: numberField(row, 'amount'),
          category: stringField(row, 'category'),
          entry_date: stringField(row, 'entry_date'),
          payment_method: stringField(row, 'payment_method'),
          description: nullableStringField(row, 'description'),
          recurring_rule_id: nullableStringField(row, 'recurring_rule_id'),
          occurrence_date: nullableStringField(row, 'occurrence_date'),
          idempotency_key: stringField(row, 'idempotency_key'),
          created_at: stringField(row, 'created_at'),
          updated_at: stringField(row, 'updated_at'),
        },
        {
          entry_type: enumField(row, 'entry_type', ['income', 'expense'] as const),
          title: stringField(row, 'title'),
          source: nullableStringField(row, 'source'),
          amount: numberField(row, 'amount'),
          category: stringField(row, 'category'),
          entry_date: stringField(row, 'entry_date'),
          payment_method: stringField(row, 'payment_method'),
          description: nullableStringField(row, 'description'),
          recurring_rule_id: nullableStringField(row, 'recurring_rule_id'),
          occurrence_date: nullableStringField(row, 'occurrence_date'),
          updated_at: stringField(row, 'updated_at'),
        },
      )
    case 'personal_finance_recurring_rules':
      return makePayload('personal_finance_recurring_rules',
        {
          id,
          user_id: userId,
          entry_type: enumField(row, 'entry_type', ['income', 'expense'] as const),
          title: stringField(row, 'title'),
          source: nullableStringField(row, 'source'),
          amount: numberField(row, 'amount'),
          category: stringField(row, 'category'),
          payment_method: stringField(row, 'payment_method'),
          description: nullableStringField(row, 'description'),
          frequency: enumField(row, 'frequency', ['weekly', 'monthly', 'yearly'] as const),
          starts_on: stringField(row, 'starts_on'),
          next_occurrence: stringField(row, 'next_occurrence'),
          ends_on: nullableStringField(row, 'ends_on'),
          is_active: booleanField(row, 'is_active'),
          created_at: stringField(row, 'created_at'),
          updated_at: stringField(row, 'updated_at'),
        },
        {
          entry_type: enumField(row, 'entry_type', ['income', 'expense'] as const),
          title: stringField(row, 'title'),
          source: nullableStringField(row, 'source'),
          amount: numberField(row, 'amount'),
          category: stringField(row, 'category'),
          payment_method: stringField(row, 'payment_method'),
          description: nullableStringField(row, 'description'),
          frequency: enumField(row, 'frequency', ['weekly', 'monthly', 'yearly'] as const),
          starts_on: stringField(row, 'starts_on'),
          next_occurrence: stringField(row, 'next_occurrence'),
          ends_on: nullableStringField(row, 'ends_on'),
          is_active: booleanField(row, 'is_active'),
          updated_at: stringField(row, 'updated_at'),
        },
      )
    case 'personal_finance_budgets':
      return makePayload('personal_finance_budgets',
        {
          id,
          user_id: userId,
          category: stringField(row, 'category'),
          month_start: stringField(row, 'month_start'),
          amount: numberField(row, 'amount'),
          created_at: stringField(row, 'created_at'),
          updated_at: stringField(row, 'updated_at'),
        },
        {
          category: stringField(row, 'category'),
          month_start: stringField(row, 'month_start'),
          amount: numberField(row, 'amount'),
          updated_at: stringField(row, 'updated_at'),
        },
      )
    case 'savings_goals':
      return makePayload('savings_goals',
        {
          id,
          user_id: userId,
          name: stringField(row, 'name'),
          target_amount: numberField(row, 'target_amount'),
          target_date: nullableStringField(row, 'target_date'),
          created_at: stringField(row, 'created_at'),
          updated_at: stringField(row, 'updated_at'),
        },
        {
          name: stringField(row, 'name'),
          target_amount: numberField(row, 'target_amount'),
          target_date: nullableStringField(row, 'target_date'),
          updated_at: stringField(row, 'updated_at'),
        },
      )
    case 'savings_goal_contributions':
      return makePayload('savings_goal_contributions',
        {
          id,
          user_id: userId,
          goal_id: stringField(row, 'goal_id'),
          amount: numberField(row, 'amount'),
          contribution_date: stringField(row, 'contribution_date'),
          notes: nullableStringField(row, 'notes'),
          idempotency_key: stringField(row, 'idempotency_key'),
          created_at: stringField(row, 'created_at'),
          updated_at: stringField(row, 'updated_at'),
        },
        {
          goal_id: stringField(row, 'goal_id'),
          amount: numberField(row, 'amount'),
          contribution_date: stringField(row, 'contribution_date'),
          notes: nullableStringField(row, 'notes'),
          updated_at: stringField(row, 'updated_at'),
        },
      )
    case 'payment_audit':
      throw new Error('Payment audit entries are created by the server’s payment audit trigger.')
  }
}

function rowIdForTable(table: SyncTable, record: Record<string, unknown>) {
  if (table === 'person_reminder_preferences') return stringField(record, 'person_id')
  if (table === 'transaction_reminder_preferences') return stringField(record, 'transaction_id')
  if (table === 'user_settings') return stringField(record, 'user_id')
  if (table === 'personal_finance_entries' && typeof record.server_id === 'string') return record.server_id
  return stringField(record, 'id')
}

async function assertSession(userId: string, signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('Synchronization was cancelled.', 'AbortError')
  const { data, error } = await requireSupabase().auth.getSession()
  if (error) throw error
  if (data.session?.user.id !== userId) throw new DOMException('The signed-in account changed during synchronization.', 'AbortError')
  attachSyncAbortSignal(data.session.access_token, signal)
}

async function selectRemoteRecord(
  table: SyncTable,
  record: Record<string, unknown>,
  userId: string,
  signal: AbortSignal,
): Promise<Record<string, unknown> | null> {
  await assertSession(userId, signal)
  const client = requireSupabase()
  const id = rowIdForTable(table, record)
  switch (table) {
    case 'profiles': {
      const { data, error } = await client.from('profiles').select('*').eq('id', id).maybeSingle()
      if (error) throw error
      return data ? { ...data, user_id: userId } : null
    }
    case 'user_settings': {
      const { data, error } = await client.from('user_settings').select('*').eq('user_id', userId).maybeSingle()
      if (error) throw error
      return data ? { ...data, id: userId } : null
    }
    case 'people': {
      const { data, error } = await client.from('people').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
      if (error) throw error
      return data ? { ...data } : null
    }
    case 'transactions': {
      const { data, error } = await client.from('transactions').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
      if (error) throw error
      return data ? { ...data } : null
    }
    case 'payments': {
      const { data, error } = await client.from('payments').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
      if (error) throw error
      return data ? { ...data } : null
    }
    case 'reminders': {
      const { data, error } = await client.from('reminders').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
      if (error) throw error
      return data ? { ...data } : null
    }
    case 'reminder_rules': {
      const { data, error } = await client.from('reminder_rules').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
      if (error) throw error
      return data ? { ...data } : null
    }
    case 'person_reminder_preferences': {
      const personId = stringField(record, 'person_id')
      const { data, error } = await client.from('person_reminder_preferences').select('*').eq('user_id', userId).eq('person_id', personId).maybeSingle()
      if (error) throw error
      return data ? { ...data, id: record.id } : null
    }
    case 'transaction_reminder_preferences': {
      const transactionId = stringField(record, 'transaction_id')
      const { data, error } = await client.from('transaction_reminder_preferences').select('*').eq('user_id', userId).eq('transaction_id', transactionId).maybeSingle()
      if (error) throw error
      return data ? { ...data, id: record.id } : null
    }
    case 'message_history': {
      const byId = await client.from('message_history').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
      if (byId.error) throw byId.error
      if (byId.data) return { ...byId.data }
      const { data, error } = await client.from('message_history').select('*')
        .eq('idempotency_key', stringField(record, 'idempotency_key')).eq('user_id', userId)
        .maybeSingle()
      if (error) throw error
      return data ? { ...data } : null
    }
    case 'personal_finance_entries': {
      const byId = await client.from('personal_finance_entries').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
      if (byId.error) throw byId.error
      if (byId.data) return { ...byId.data }
      if (typeof record.recurring_rule_id === 'string' && typeof record.occurrence_date === 'string') {
        const { data, error } = await client.from('personal_finance_entries').select('*')
          .eq('recurring_rule_id', record.recurring_rule_id)
          .eq('occurrence_date', record.occurrence_date)
          .eq('user_id', userId)
          .maybeSingle()
        if (error) throw error
        return data ? { ...data } : null
      }
      return null
    }
    case 'personal_finance_recurring_rules':
      return queryOwnedRecord(client, 'personal_finance_recurring_rules', id, userId)
    case 'personal_finance_budgets':
      return queryOwnedRecord(client, 'personal_finance_budgets', id, userId)
    case 'savings_goals':
      return queryOwnedRecord(client, 'savings_goals', id, userId)
    case 'savings_goal_contributions':
      return queryOwnedRecord(client, 'savings_goal_contributions', id, userId)
  }
}

async function queryOwnedRecord(
  client: ReturnType<typeof requireSupabase>,
  table: 'personal_finance_recurring_rules' | 'personal_finance_budgets' | 'savings_goals' | 'savings_goal_contributions',
  id: string,
  userId: string,
) {
  const { data, error } = await client.from(table).select('*').eq('id', id).eq('user_id', userId).maybeSingle()
  if (error) throw error
  return data ? { ...data } : null
}

async function insertRemote(payload: InsertPayload, userId: string, signal: AbortSignal): Promise<Record<string, unknown>> {
  await assertSession(userId, signal)
  const client = requireSupabase()
  switch (payload.table) {
    case 'profiles': {
      const { data, error } = await client.from('profiles').insert(payload.insert).select('*').single()
      if (error) throw error
      return { ...data, user_id: payload.insert.id }
    }
    case 'user_settings': {
      const { data, error } = await client.from('user_settings').insert(payload.insert).select('*').single()
      if (error) throw error
      return { ...data, id: userId }
    }
    case 'people': {
      const { data, error } = await client.from('people').insert(payload.insert).select('*').single()
      if (error) throw error
      return { ...data }
    }
    case 'transactions': {
      const { data, error } = await client.from('transactions').insert(payload.insert).select('*').single()
      if (error) throw error
      return { ...data }
    }
    case 'payments': {
      const payment = { ...payload.insert }
      const { data: paymentId, error } = await client.rpc('create_payment_with_id', {
        p_payment_id: payment.id,
        p_transaction_id: payment.transaction_id,
        p_payment_amount: payment.payment_amount,
        p_payment_date: payment.payment_date,
        p_payment_method: payment.payment_method,
        p_reference_number: payment.reference_number,
        p_notes: payment.notes,
        p_idempotency_key: payment.idempotency_key,
      })
      if (error) throw error
      if (paymentId !== payment.id) throw new Error('The server did not confirm the payment identity.')
      await assertSession(userId, signal)
      const { data: confirmedPayment, error: paymentError } = await client.from('payments')
        .select('*').eq('id', paymentId).eq('user_id', userId).single()
      if (paymentError) throw paymentError
      return { ...confirmedPayment }
    }
    case 'reminders': {
      const { data, error } = await client.from('reminders').insert(payload.insert).select('*').single()
      if (error) throw error
      return { ...data }
    }
    case 'reminder_rules': {
      const { data, error } = await client.from('reminder_rules').insert(payload.insert).select('*').single()
      if (error) throw error
      return { ...data }
    }
    case 'person_reminder_preferences': {
      const { data, error } = await client.from('person_reminder_preferences').insert(payload.insert).select('*').single()
      if (error) throw error
      return { ...data, id: `${payload.insert.user_id}:${payload.insert.person_id}` }
    }
    case 'transaction_reminder_preferences': {
      const { data, error } = await client.from('transaction_reminder_preferences').insert(payload.insert).select('*').single()
      if (error) throw error
      return { ...data, id: `${payload.insert.user_id}:${payload.insert.transaction_id}` }
    }
    case 'message_history': {
      const { data, error } = await client.rpc('sync_message_history', {
        p_id: stringField({ id: payload.insert.id }, 'id'),
        p_person_id: payload.insert.person_id,
        p_transaction_id: payload.insert.transaction_id ?? null,
        p_payment_id: payload.insert.payment_id ?? null,
        p_reminder_id: payload.insert.reminder_id ?? null,
        p_message_type: payload.insert.message_type,
        p_message_content: payload.insert.message_content,
        p_recipient_phone: payload.insert.recipient_phone,
        p_delivery_status: payload.insert.delivery_status ?? 'queued',
        p_api_message_id: payload.insert.api_message_id ?? null,
        p_failure_reason: payload.insert.failure_reason ?? null,
        p_attempt_count: payload.insert.attempt_count ?? 0,
        p_idempotency_key: payload.insert.idempotency_key,
        p_sent_at: payload.insert.sent_at ?? null,
        p_delivered_at: payload.insert.delivered_at ?? null,
        p_read_at: payload.insert.read_at ?? null,
        p_created_at: payload.insert.created_at ?? new Date().toISOString(),
      })
      if (error) throw error
      if (!data) throw new Error('The server did not return the synchronized message identity.')
      return { ...payload.insert, id: data, user_id: payload.insert.user_id }
    }
    case 'personal_finance_entries':
    case 'personal_finance_recurring_rules':
    case 'personal_finance_budgets':
    case 'savings_goals':
    case 'savings_goal_contributions': {
      const { data, error } = await client.from(payload.table).insert(payload.insert).select('*').single()
      if (error) throw error
      return { ...data }
    }
  }
}

async function updateRemote(
  payload: InsertPayload,
  entry: SyncQueueEntry,
  expectedServer: Record<string, unknown>,
  signal: AbortSignal,
): Promise<Record<string, unknown> | null> {
  const client = requireSupabase()
  const record = entry.record
  const userId = record.user_id
  const id = rowIdForTable(payload.table, record)
  await assertSession(userId, signal)
  switch (payload.table) {
    case 'profiles': {
      const { data, error } = await client.from('profiles').update(payload.update).eq('id', id)
        .eq('updated_at', stringField(expectedServer, 'updated_at')).select('*').maybeSingle()
      if (error) throw error
      return data ? { ...data, user_id: userId } : null
    }
    case 'user_settings': {
      const { data, error } = await client.from('user_settings').update(payload.update).eq('user_id', userId)
        .eq('updated_at', stringField(expectedServer, 'updated_at')).select('*').maybeSingle()
      if (error) throw error
      return data ? { ...data, id: userId } : null
    }
    case 'people': {
      const { data, error } = await client.from('people').update(payload.update).eq('id', id).eq('user_id', userId)
        .eq('updated_at', stringField(expectedServer, 'updated_at')).select('*').maybeSingle()
      if (error) throw error
      return data ? { ...data } : null
    }
    case 'transactions': {
      const { data, error } = await client.from('transactions').update(payload.update).eq('id', id).eq('user_id', userId)
        .eq('updated_at', stringField(expectedServer, 'updated_at')).select('*').maybeSingle()
      if (error) throw error
      return data ? { ...data } : null
    }
    case 'payments': {
      const expected = JSON.parse(JSON.stringify(entry.record.sync_base)) as Json
      const { data, error } = await client.rpc('sync_update_payment', {
        p_payment_id: id,
        p_expected: expected,
        p_payment_amount: numberField(record, 'payment_amount'),
        p_payment_date: stringField(record, 'payment_date'),
        p_payment_method: stringField(record, 'payment_method'),
        p_reference_number: nullableStringField(record, 'reference_number'),
        p_notes: nullableStringField(record, 'notes'),
      })
      if (error) throw error
      if (data !== id) throw new Error('The server did not confirm the updated payment identity.')
      await assertSession(userId, signal)
      const { data: payment, error: paymentError } = await client.from('payments').select('*').eq('id', id)
        .eq('user_id', userId).single()
      if (paymentError) throw paymentError
      return { ...payment }
    }
    case 'reminders': {
      const { data, error } = await client.from('reminders').update(payload.update).eq('id', id).eq('user_id', userId)
        .eq('updated_at', stringField(expectedServer, 'updated_at')).select('*').maybeSingle()
      if (error) throw error
      return data ? { ...data } : null
    }
    case 'reminder_rules': {
      const { data, error } = await client.from('reminder_rules').update(payload.update).eq('id', id).eq('user_id', userId)
        .eq('updated_at', stringField(expectedServer, 'updated_at')).select('*').maybeSingle()
      if (error) throw error
      return data ? { ...data } : null
    }
    case 'person_reminder_preferences': {
      const personId = stringField(record, 'person_id')
      const { data, error } = await client.from('person_reminder_preferences').update(payload.update)
        .eq('user_id', userId).eq('person_id', personId).eq('updated_at', stringField(expectedServer, 'updated_at'))
        .select('*').maybeSingle()
      if (error) throw error
      return data ? { ...data, id: record.id } : null
    }
    case 'transaction_reminder_preferences': {
      const transactionId = stringField(record, 'transaction_id')
      const { data, error } = await client.from('transaction_reminder_preferences').update(payload.update)
        .eq('user_id', userId).eq('transaction_id', transactionId).eq('updated_at', stringField(expectedServer, 'updated_at'))
        .select('*').maybeSingle()
      if (error) throw error
      return data ? { ...data, id: record.id } : null
    }
    case 'message_history':
      throw new SyncConflictError('Message history is append-only and cannot be overwritten.')
    case 'personal_finance_entries': {
      const { data, error } = await client.from('personal_finance_entries').update(payload.update)
        .eq('id', id).eq('user_id', userId)
        .eq('updated_at', stringField(expectedServer, 'updated_at')).select('*').maybeSingle()
      if (error) throw error
      return data ? { ...data } : null
    }
    case 'personal_finance_recurring_rules': {
      const { data, error } = await client.from('personal_finance_recurring_rules').update(payload.update)
        .eq('id', id).eq('user_id', userId)
        .eq('updated_at', stringField(expectedServer, 'updated_at')).select('*').maybeSingle()
      if (error) throw error
      return data ? { ...data } : null
    }
    case 'personal_finance_budgets': {
      const { data, error } = await client.from('personal_finance_budgets').update(payload.update)
        .eq('id', id).eq('user_id', userId)
        .eq('updated_at', stringField(expectedServer, 'updated_at')).select('*').maybeSingle()
      if (error) throw error
      return data ? { ...data } : null
    }
    case 'savings_goals': {
      const { data, error } = await client.from('savings_goals').update(payload.update)
        .eq('id', id).eq('user_id', userId)
        .eq('updated_at', stringField(expectedServer, 'updated_at')).select('*').maybeSingle()
      if (error) throw error
      return data ? { ...data } : null
    }
    case 'savings_goal_contributions': {
      const { data, error } = await client.from('savings_goal_contributions').update(payload.update)
        .eq('id', id).eq('user_id', userId)
        .eq('updated_at', stringField(expectedServer, 'updated_at')).select('*').maybeSingle()
      if (error) throw error
      return data ? { ...data } : null
    }
  }
}

async function syncTombstones(userId: string, signal: AbortSignal) {
  const client = requireSupabase()
  for (let offset = 0; ; offset += 500) {
    await assertSession(userId, signal)
    const { data, error } = await client.from('sync_tombstones')
      .select('table_name, record_id')
      .eq('user_id', userId)
      .order('deleted_at', { ascending: true })
      .range(offset, offset + 499)
    if (error) throw error
    const tombstones = data ?? []
    for (const tombstone of tombstones) {
      const allowedTables: readonly StoreName[] = [
        'people', 'transactions', 'payments', 'reminders', 'reminder_rules',
        'person_reminder_preferences', 'transaction_reminder_preferences', 'message_history',
        'personal_finance_entries', 'personal_finance_recurring_rules', 'personal_finance_budgets',
        'savings_goals', 'savings_goal_contributions',
      ]
      if (!allowedTables.includes(tombstone.table_name as StoreName)) {
        throw new Error('The server returned an unsupported synchronization tombstone.')
      }
      const table = tombstone.table_name as StoreName
      const localId = table === 'person_reminder_preferences' || table === 'transaction_reminder_preferences'
        ? `${userId}:${tombstone.record_id}`
        : tombstone.record_id
      await markLocalRecordDeletedFromServer(table, localId, userId)
    }
    if (tombstones.length < 500) return
  }
}

async function hasSyncedDependency(store: StoreName, id: string, userId: string) {
  const queue = await listSyncQueue(userId)
  const pending = queue.find(({ storeName, record }) => storeName === store && record.id === id)
  if (pending) return pending
  const local = await getLocal(store, id, userId)
  if (!local?.server_id) throw new Error(`The related ${store.replaceAll('_', ' ')} record is not available in this account.`)
  return undefined
}

class SyncDependencyPendingError extends Error {}

async function ensureRelationships(entry: SyncQueueEntry) {
  const record = entry.record
  const userId = record.user_id
  const required: Array<[StoreName, string]> = []
  if (entry.storeName === 'transactions') required.push(['people', stringField(record, 'person_id')])
  if (entry.storeName === 'payments') required.push(['transactions', stringField(record, 'transaction_id')])
  if (entry.storeName === 'reminders') {
    required.push(['people', stringField(record, 'person_id')], ['transactions', stringField(record, 'transaction_id')])
    if (typeof record.rule_id === 'string') required.push(['reminder_rules', record.rule_id])
  }
  if (entry.storeName === 'person_reminder_preferences') required.push(['people', stringField(record, 'person_id')])
  if (entry.storeName === 'transaction_reminder_preferences') required.push(['transactions', stringField(record, 'transaction_id')])
  if (entry.storeName === 'message_history') {
    required.push(['people', stringField(record, 'person_id')])
    if (typeof record.transaction_id === 'string') required.push(['transactions', record.transaction_id])
    if (typeof record.payment_id === 'string') required.push(['payments', record.payment_id])
    if (typeof record.reminder_id === 'string') required.push(['reminders', record.reminder_id])
  }
  if (entry.storeName === 'personal_finance_entries' && typeof record.recurring_rule_id === 'string') {
    required.push(['personal_finance_recurring_rules', record.recurring_rule_id])
  }
  if (entry.storeName === 'savings_goal_contributions') {
    required.push(['savings_goals', stringField(record, 'goal_id')])
  }
  for (const [store, id] of required) {
    const dependency = await hasSyncedDependency(store, id, userId)
    if (dependency?.record.sync_status === 'failed' || dependency?.record.sync_status === 'conflict') {
      throw new Error(`The related ${store.replaceAll('_', ' ')} record must be resolved before this record can synchronize.`)
    }
    if (dependency) {
      throw new SyncDependencyPendingError(`Waiting for the related ${store.replaceAll('_', ' ')} record to synchronize first.`)
    }
  }
}

async function saveAsSynced(entry: SyncQueueEntry, serverRecord: Record<string, unknown>, serverId?: string) {
  const record = entry.record
  const id = rowIdForTable(entry.storeName as SyncTable, record)
  const base: Record<string, unknown> = { ...serverRecord }
  if (entry.storeName === 'profiles') base.user_id = record.user_id
  await confirmSyncSuccess(entry.storeName, record.id, record.user_id, base, serverId ?? id, record.updated_at)
}

async function markConflict(entry: SyncQueueEntry, message: string, serverRecord?: Record<string, unknown>) {
  await updateSyncMetadata(entry.storeName, entry.record.id, entry.record.user_id, {
    sync_status: 'conflict',
    last_sync_error: message.slice(0, MAX_ERROR_LENGTH),
    conflict_record: serverRecord ? { ...serverRecord } : null,
  }, entry.record.updated_at)
}

function isPersonalFinanceStore(storeName: StoreName): storeName is
  | 'personal_finance_entries'
  | 'personal_finance_recurring_rules'
  | 'personal_finance_budgets'
  | 'savings_goals'
  | 'savings_goal_contributions' {
  return storeName === 'personal_finance_entries'
    || storeName === 'personal_finance_recurring_rules'
    || storeName === 'personal_finance_budgets'
    || storeName === 'savings_goals'
    || storeName === 'savings_goal_contributions'
}

async function syncOne(entry: SyncQueueEntry, signal: AbortSignal) {
  const { record, storeName } = entry
  if (storeName === 'payment_audit') {
    const paymentId = stringField(record, 'payment_id')
    const dependency = await hasSyncedDependency('payments', paymentId, record.user_id)
    if (dependency?.record.sync_status === 'failed' || dependency?.record.sync_status === 'conflict') {
      throw new Error('The related payment must be resolved before its audit record can synchronize.')
    }
    if (dependency) {
      throw new SyncDependencyPendingError('Waiting for the related payment to synchronize before saving its audit record.')
    }
    await updateSyncMetadata(storeName, record.id, record.user_id, {
      sync_status: 'synced',
      synced_at: new Date().toISOString(),
      retry_count: 0,
      last_sync_error: null,
    }, record.updated_at)
    return
  }

  if (record.deleted_at) {
    if (!record.server_id) {
      const pendingPayload = buildPayload(entry)
      const possibleRemote = await selectRemoteRecord(pendingPayload.table, record, record.user_id, signal)
      if (!possibleRemote) {
        await updateSyncMetadata(storeName, record.id, record.user_id, {
          sync_status: 'synced',
          synced_at: new Date().toISOString(),
          retry_count: 0,
          last_sync_error: null,
        }, record.updated_at)
        return
      }
    }
    await assertSession(record.user_id, signal)
    const deleteArgs = {
      p_table_name: storeName,
      p_record_id: rowIdForTable(storeName as SyncTable, record),
    }
    const deleteResult = isPersonalFinanceStore(storeName)
      ? await requireSupabase().rpc('delete_personal_finance_sync_record', deleteArgs)
      : await requireSupabase().rpc('delete_sync_record', deleteArgs)
    const { data, error } = deleteResult
    if (error) throw error
    if (!data) throw new Error('The server did not confirm the deletion.')
    await updateSyncMetadata(storeName, record.id, record.user_id, {
      sync_status: 'synced',
      synced_at: new Date().toISOString(),
      retry_count: 0,
      last_sync_error: null,
    }, record.updated_at)
    return
  }

  await ensureRelationships(entry)
  await assertSession(record.user_id, signal)
  const payload = buildPayload(entry)
  const remote = await selectRemoteRecord(payload.table, record, record.user_id, signal)
  if (remote) {
    if (matchesPayload(remote, { ...payload.insert }, payload.table)) {
      await saveAsSynced(entry, remote, typeof remote.id === 'string' ? remote.id : undefined)
      return
    }
    if (!record.server_id || !record.sync_base) {
      await markConflict(entry, 'A server record already exists with this identifier and different data. Review both versions before choosing one.', remote)
      return
    }
    if (!syncSnapshotsEqual(remote, record.sync_base)) {
      await markConflict(entry, 'The server record changed while this device had unsynchronized edits. Review both versions before choosing one.', remote)
      return
    }
    const updated = await updateRemote(payload, entry, remote, signal)
    if (!updated) {
      const latest = await selectRemoteRecord(payload.table, record, record.user_id, signal)
      await markConflict(entry, 'The server record changed during synchronization. Review both versions before choosing one.', latest ?? undefined)
      return
    }
    await saveAsSynced(entry, updated)
    return
  }

  if (record.server_id) {
    await markConflict(entry, 'The server copy was deleted while this device had unsynchronized edits. Accept the server deletion or retain these changes for review.', { __deleted: true })
    return
  }
  const inserted = await insertRemote(payload, record.user_id, signal)
  const expectedId = rowIdForTable(payload.table, record)
  const responseId = payload.table === 'person_reminder_preferences'
    ? stringField(inserted, 'person_id')
    : payload.table === 'transaction_reminder_preferences'
      ? stringField(inserted, 'transaction_id')
      : payload.table === 'user_settings'
        ? stringField(inserted, 'user_id')
        : stringField(inserted, 'id')
  const isMessageIdempotencyMatch = payload.table === 'message_history'
    && inserted.idempotency_key === record.idempotency_key
  if ((responseId !== expectedId && !isMessageIdempotencyMatch) || (payload.table !== 'profiles' && inserted.user_id !== record.user_id)) {
    throw new Error('The server response did not match the local record identity or account.')
  }
  await saveAsSynced(entry, inserted, responseId)
}

function uploadOrder(entry: SyncQueueEntry) {
  const order: StoreName[] = [
    'profiles', 'user_settings', 'people', 'transactions', 'payments',
    'reminder_rules', 'person_reminder_preferences', 'transaction_reminder_preferences',
    'personal_finance_recurring_rules', 'savings_goals', 'personal_finance_budgets',
    'personal_finance_entries', 'savings_goal_contributions',
    'reminders', 'message_history', 'payment_audit',
  ]
  return entry.record.deleted_at ? -order.indexOf(entry.storeName) : order.indexOf(entry.storeName)
}

async function refreshState(userId: string, phase: SyncPhase, error: string | null = null) {
  const counts = await getSyncCounts(userId)
  const lastSuccessfulSync = getLastSuccessfulSync(userId)
  emitState({
    userId,
    phase,
    pending: counts.pending + counts.syncing,
    failed: counts.failed,
    conflicts: counts.conflict,
    lastSuccessfulSync,
    error,
  })
}

async function runSync(userId: string, reconcile: boolean, signal: AbortSignal) {
  if (!navigator.onLine) {
    await refreshState(userId, 'offline')
    return
  }
  await refreshState(userId, 'syncing')
  try {
    await assertSession(userId, signal)
    await recoverInterruptedSync(userId)

    let lastPull = 0
    try {
      lastPull = Number(window.localStorage.getItem(`${RECONCILE_KEY_PREFIX}${userId}`) ?? 0)
    } catch (error) {
      console.error('LEN_DEN could not read the last reconciliation time.', error)
    }
    if (reconcile || Date.now() - lastPull >= FULL_PULL_INTERVAL) {
      await initializeLocalData(userId)
      await assertSession(userId, signal)
      await syncTombstones(userId, signal)
      try {
        window.localStorage.setItem(`${RECONCILE_KEY_PREFIX}${userId}`, String(Date.now()))
      } catch (error) {
        console.error('LEN_DEN could not persist the last reconciliation time.', error)
      }
    }

    const entries = (await listSyncQueue(userId))
      .filter(({ record }) => record.sync_status === 'pending')
      .sort((left, right) => uploadOrder(left) - uploadOrder(right))
      let firstError: string | null = null
      let waitingOnDependency = false
    for (const entry of entries) {
      if (signal.aborted) break
      const claimed = await updateSyncMetadata(entry.storeName, entry.record.id, userId, {
        sync_status: 'syncing',
        last_sync_attempt_at: new Date().toISOString(),
      }, entry.record.updated_at)
      if (!claimed) continue
      const currentEntry = {
        ...entry,
        record: { ...entry.record, sync_status: 'syncing' as const },
      }
      try {
        await syncOne(currentEntry, signal)
      } catch (error) {
        if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error
        if (error instanceof SyncDependencyPendingError) {
          waitingOnDependency = true
          await updateSyncMetadata(entry.storeName, entry.record.id, userId, {
            sync_status: 'pending',
            last_sync_error: errorText(error),
          }, entry.record.updated_at)
        } else if (isConflict(error)) {
          await markConflict(currentEntry, errorText(error))
        } else {
          const retryCount = entry.record.retry_count + 1
          const retryable = !isPermanentFailure(error) && retryCount < MAX_RETRIES
          await updateSyncMetadata(entry.storeName, entry.record.id, userId, {
            sync_status: retryable ? 'pending' : 'failed',
            retry_count: retryCount,
            last_sync_error: errorText(error),
          }, entry.record.updated_at)
          if (retryable && !firstError) firstError = errorText(error)
        }
      }
    }
    if (signal.aborted) return

    const counts = await getSyncCounts(userId)
    const allClear = counts.pending === 0 && counts.syncing === 0 && counts.failed === 0 && counts.conflict === 0
    if (allClear) {
      const now = new Date().toISOString()
      setLastSuccessfulSync(userId, now)
      await refreshState(userId, 'synced')
      return
    }
    const error = firstError ?? (
      counts.conflict > 0
        ? 'Some records need conflict review before they can be synchronized.'
        : counts.failed > 0
          ? 'Some records failed to synchronize. Review the error details or retry them.'
          : null
    )
    await refreshState(userId, counts.failed || counts.conflict ? 'failed' : 'pending', error)
    if (firstError) scheduleRetry(userId, await listSyncQueue(userId))
    else if (waitingOnDependency || counts.pending > 0) scheduleWake(userId, 1000)
  } catch (error) {
    if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return
    await refreshState(userId, 'failed', errorText(error))
  }
}

function scheduleRetry(userId: string, entries: SyncQueueEntry[]) {
  if (retryTimers.has(userId)) window.clearTimeout(retryTimers.get(userId))
  const delays = entries
    .filter(({ record }) => record.sync_status === 'pending' && record.retry_count > 0)
    .map(({ record }) => Math.min(60_000, 1000 * (2 ** record.retry_count)))
  if (!delays.length) return
  const timer = window.setTimeout(() => {
    retryTimers.delete(userId)
    void syncUser(userId, false)
  }, Math.min(...delays))
  retryTimers.set(userId, timer)
}

function scheduleWake(userId: string, delayMs: number) {
  if (retryTimers.has(userId)) window.clearTimeout(retryTimers.get(userId))
  const timer = window.setTimeout(() => {
    retryTimers.delete(userId)
    void syncUser(userId, false)
  }, delayMs)
  retryTimers.set(userId, timer)
}

export function syncUser(userId: string, reconcile = false) {
  if (!userId) return Promise.resolve()
  try {
    requireSupabase()
  } catch (error) {
    return refreshState(userId, 'failed', errorText(error))
  }
  const existing = activeRuns.get(userId)
  if (existing) return existing
  if (!navigator.onLine) return refreshState(userId, 'offline')

  const controller = new AbortController()
  controllers.set(userId, controller)
  const run = async () => {
    const execute = () => runSync(userId, reconcile, controller.signal)
    if (navigator.locks) {
      await navigator.locks.request(`len-den-sync-${userId}`, { mode: 'exclusive', signal: controller.signal }, execute)
    } else {
      await execute()
    }
  }
  const promise = run().catch(async (error: unknown) => {
    if (!controller.signal.aborted) await refreshState(userId, 'failed', errorText(error))
  }).finally(() => {
    clearSyncAbortSignals(controller.signal)
    if (controllers.get(userId) === controller) controllers.delete(userId)
    activeRuns.delete(userId)
  })
  activeRuns.set(userId, promise)
  return promise
}

export async function readSyncState(userId: string): Promise<SyncViewState> {
  const counts = await getSyncCounts(userId)
  const phase: SyncPhase = !navigator.onLine
    ? 'offline'
    : counts.failed || counts.conflict
      ? 'failed'
      : counts.pending || counts.syncing
        ? 'pending'
        : 'idle'
  return {
    userId,
    phase,
    pending: counts.pending + counts.syncing,
    failed: counts.failed,
    conflicts: counts.conflict,
    lastSuccessfulSync: getLastSuccessfulSync(userId),
    error: null,
  }
}

export function stopSync(userId: string) {
  const controller = controllers.get(userId)
  controller?.abort()
  if (controller) clearSyncAbortSignals(controller.signal)
  controllers.delete(userId)
  const timer = retryTimers.get(userId)
  if (timer !== undefined) window.clearTimeout(timer)
  retryTimers.delete(userId)
}

export async function retryFailedSync(userId: string) {
  const entries = await listSyncQueue(userId)
  await Promise.all(entries.filter(({ record }) => record.sync_status === 'failed').map(({ storeName, record }) => (
    updateSyncMetadata(storeName, record.id, userId, {
      sync_status: 'pending',
      retry_count: 0,
      last_sync_error: null,
    }, record.updated_at)
  )))
  return syncUser(userId, false)
}

export async function resolveSyncRecordConflict(
  userId: string,
  storeName: StoreName,
  id: string,
  choice: 'local' | 'server',
) {
  const record = await getLocal(storeName, id, userId)
  if (!record || record.sync_status !== 'conflict' || !record.conflict_record) return false
  if (!navigator.onLine) throw new Error('Connect to the internet before resolving a synchronization conflict.')
  const syncMetadataKeys = new Set([
    'local_id', 'server_id', 'sync_status', 'deleted_at', 'last_sync_attempt_at',
    'synced_at', 'retry_count', 'last_sync_error', 'server_updated_at', 'sync_base', 'conflict_record',
  ])
  const localSnapshot = Object.fromEntries(Object.entries(record).filter(([key]) => !syncMetadataKeys.has(key)))
  const { data: auditId, error: auditError } = await requireSupabase().rpc('record_sync_conflict_resolution', {
    p_table_name: storeName,
    p_record_id: id,
    p_resolution: choice,
    p_local_snapshot: JSON.parse(JSON.stringify(localSnapshot)) as Json,
    p_server_snapshot: JSON.parse(JSON.stringify(record.conflict_record)) as Json,
  })
  if (auditError) throw auditError
  if (!auditId) throw new Error('The server did not confirm the conflict-resolution audit record.')
  const applied = await resolveSyncConflict(storeName, id, userId, choice)
  if (!applied) return false
  if (choice === 'local') await syncUser(userId, false)
  else await refreshState(userId, 'pending')
  return true
}
