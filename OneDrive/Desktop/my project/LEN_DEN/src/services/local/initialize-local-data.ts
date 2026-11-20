import { supabase } from '../../lib/supabase'
import { cacheRemote } from './offline.local'
import type { StoreName } from '../../lib/db/schema'

const FINANCE_TABLES: ReadonlySet<StoreName> = new Set([
  'personal_finance_entries',
  'personal_finance_recurring_rules',
  'personal_finance_budgets',
  'savings_goals',
  'savings_goal_contributions',
])

async function loadAll<T>(table: StoreName, userId: string): Promise<T[]> {
  if (!supabase) throw new Error('Supabase is not configured.')
  const rows: T[] = []
  const orderColumn = table === 'person_reminder_preferences'
    ? 'person_id'
    : table === 'transaction_reminder_preferences'
      ? 'transaction_id'
      : 'id'
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase
      .from(table as 'people')
      .select('*')
      .eq('user_id', userId)
      .order(orderColumn, { ascending: true })
      .range(offset, offset + 499)
    if (error) throw error
    rows.push(...(data as T[] ?? []))
    if ((data?.length ?? 0) < 500) return rows
  }
}

function isMissingFinanceTable(error: unknown, table: StoreName) {
  return FINANCE_TABLES.has(table)
    && typeof error === 'object'
    && error !== null
    && 'code' in error
    && error.code === 'PGRST205'
}

export async function initializeLocalData(userId: string) {
  if (!supabase || !navigator.onLine) return
  const tables: StoreName[] = [
    'people',
    'transactions',
    'payments',
    'payment_audit',
    'reminders',
    'message_history',
    'reminder_rules',
    'person_reminder_preferences',
    'transaction_reminder_preferences',
    'personal_finance_entries',
    'personal_finance_recurring_rules',
    'personal_finance_budgets',
    'savings_goals',
    'savings_goal_contributions',
  ]
  const [profileResult, settingsResult] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
    supabase.from('user_settings').select('*').eq('user_id', userId).maybeSingle(),
  ])
  if (profileResult.error) throw profileResult.error
  if (settingsResult.error) throw settingsResult.error
  if (profileResult.data) await cacheRemote('profiles', userId, [{ ...profileResult.data, user_id: userId }])
  if (settingsResult.data) await cacheRemote('user_settings', userId, [{ ...settingsResult.data, id: userId }])
  for (let offset = 0; offset < tables.length; offset += 3) {
    await Promise.all(tables.slice(offset, offset + 3).map(async (table) => {
      let inputRows: Record<string, unknown>[]
      try {
        inputRows = await loadAll<Record<string, unknown>>(table, userId)
      } catch (error) {
        if (isMissingFinanceTable(error, table)) return
        throw error
      }
      const rows = inputRows.map((row) => {
        if (typeof row.id === 'string') return row
        const key = table === 'person_reminder_preferences' ? row.person_id : row.transaction_id
        return { ...row, id: `${userId}:${String(key)}` }
      })
      await cacheRemote(table, userId, rows as Array<{ id: string; user_id: string }>)
    }))
  }
}
