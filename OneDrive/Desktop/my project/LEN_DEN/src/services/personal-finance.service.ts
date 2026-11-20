import { requireSupabase } from '../lib/supabase'
import { initializeLocalData } from './local/initialize-local-data'
import { readLocal, readLocalList, removeLocal, saveLocal } from './local/offline.local'
import { syncUser } from './sync/sync.service'
import type {
  PersonalFinanceBudget,
  PersonalFinanceEntry,
  PersonalFinanceRecurringRule,
  SavingsGoal,
  SavingsGoalContribution,
} from '../types/database.types'
import type { FinanceData, FinanceEntryInput } from '../types/personal-finance.types'

const MAX_AMOUNT = 9_999_999_999.99
const FINANCE_STORES = [
  'personal_finance_entries',
  'personal_finance_recurring_rules',
  'personal_finance_budgets',
  'savings_goals',
  'savings_goal_contributions',
] as const

function isValidDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function validateAmount(amount: number) {
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT
    || Math.abs(Math.round(amount * 100) - amount * 100) > 1e-7) {
    throw new Error('Enter an amount from 0.01 to 9,999,999,999.99 with at most two decimal places.')
  }
}

function validateText(value: string, label: string, maxLength: number) {
  const normalized = value.trim()
  if (!normalized) throw new Error(`Enter ${label}.`)
  if (normalized.length > maxLength) throw new Error(`${label[0].toUpperCase()}${label.slice(1)} must be ${maxLength} characters or fewer.`)
  return normalized
}

function todayInKathmandu() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function nextOccurrence(dateValue: string, anchorValue: string, frequency: PersonalFinanceRecurringRule['frequency']) {
  const date = new Date(`${dateValue}T00:00:00Z`)
  const anchor = new Date(`${anchorValue}T00:00:00Z`)
  if (frequency === 'weekly') date.setUTCDate(date.getUTCDate() + 7)
  else {
    const year = date.getUTCFullYear() + (frequency === 'yearly' ? 1 : 0)
    const month = frequency === 'yearly' ? anchor.getUTCMonth() : date.getUTCMonth() + 1
    const endOfTarget = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
    date.setUTCFullYear(year, month, Math.min(anchor.getUTCDate(), endOfTarget))
  }
  return date.toISOString().slice(0, 10)
}

async function materializeOfflineRecurrences(userId: string) {
  const [rules, existingEntries] = await Promise.all([
    readLocalList<PersonalFinanceRecurringRule>('personal_finance_recurring_rules', userId),
    readLocalList<PersonalFinanceEntry>('personal_finance_entries', userId),
  ])
  const existing = new Set(existingEntries
    .filter((entry) => entry.recurring_rule_id && entry.occurrence_date)
    .map((entry) => `${entry.recurring_rule_id}:${entry.occurrence_date}`))
  const today = todayInKathmandu()

  for (const rule of rules.filter((item) => item.is_active)) {
    let occurrence = rule.next_occurrence
    let generated = 0
    while (occurrence <= today && (!rule.ends_on || occurrence <= rule.ends_on) && generated < 500) {
      const occurrenceKey = `${rule.id}:${occurrence}`
      if (!existing.has(occurrenceKey)) {
        const now = new Date().toISOString()
        await saveLocal('personal_finance_entries', {
          id: crypto.randomUUID(),
          user_id: userId,
          entry_type: rule.entry_type,
          title: rule.title,
          source: rule.source,
          amount: rule.amount,
          category: rule.category,
          entry_date: occurrence,
          payment_method: rule.payment_method,
          description: rule.description,
          recurring_rule_id: rule.id,
          occurrence_date: occurrence,
          idempotency_key: crypto.randomUUID(),
          created_at: now,
          updated_at: now,
        })
        existing.add(occurrenceKey)
      }
      occurrence = nextOccurrence(occurrence, rule.starts_on, rule.frequency)
      generated += 1
    }

    if (occurrence !== rule.next_occurrence) {
      await saveLocal('personal_finance_recurring_rules', {
        ...rule,
        next_occurrence: occurrence,
        is_active: !rule.ends_on || occurrence <= rule.ends_on,
        updated_at: new Date().toISOString(),
      })
    }
  }
}

export async function loadPersonalFinanceData(userId: string): Promise<FinanceData> {
  if (navigator.onLine) {
    await syncUser(userId, true)
    const { error } = await requireSupabase().rpc('generate_due_personal_finance_entries', {
      p_until: todayInKathmandu(),
    })
    if (error) throw error
    await initializeLocalData(userId)
  } else {
    await materializeOfflineRecurrences(userId)
  }

  const [entries, recurringRules, budgets, goals, contributions] = await Promise.all([
    readLocalList<PersonalFinanceEntry>('personal_finance_entries', userId),
    readLocalList<PersonalFinanceRecurringRule>('personal_finance_recurring_rules', userId),
    readLocalList<PersonalFinanceBudget>('personal_finance_budgets', userId),
    readLocalList<SavingsGoal>('savings_goals', userId),
    readLocalList<SavingsGoalContribution>('savings_goal_contributions', userId),
  ])
  return { entries, recurringRules, budgets, goals, contributions }
}

export async function savePersonalFinanceEntry(userId: string, input: FinanceEntryInput, id?: string) {
  const title = validateText(input.title, 'an income or expense title', 160)
  const category = validateText(input.category, 'a category', 100)
  const paymentMethod = validateText(input.payment_method, 'a payment method', 80)
  const source = input.entry_type === 'income' ? validateText(input.source ?? '', 'an income source', 120) : null
  const description = input.description?.trim() || null
  validateAmount(input.amount)
  if (!isValidDate(input.entry_date)) throw new Error('Choose a valid transaction date.')
  if (description && description.length > 2000) throw new Error('Description must be 2,000 characters or fewer.')
  if (input.ends_on && (!isValidDate(input.ends_on) || input.ends_on < input.entry_date)) {
    throw new Error('Choose an end date on or after the first occurrence.')
  }

  const now = new Date().toISOString()
  if (input.frequency) {
    if (id) throw new Error('Edit recurring schedules from the recurring schedules list.')
    const rule: PersonalFinanceRecurringRule = {
      id: crypto.randomUUID(),
      user_id: userId,
      entry_type: input.entry_type,
      title,
      source,
      amount: input.amount,
      category,
      payment_method: paymentMethod,
      description,
      frequency: input.frequency,
      starts_on: input.entry_date,
      next_occurrence: input.entry_date,
      ends_on: input.ends_on || null,
      is_active: true,
      created_at: now,
      updated_at: now,
    }
    await saveLocal('personal_finance_recurring_rules', rule)
    return { id: rule.id, recurring: true }
  }

  const current = id ? await readLocal<PersonalFinanceEntry>('personal_finance_entries', id, userId) : null
  const entry: PersonalFinanceEntry = {
    id: id ?? crypto.randomUUID(),
    user_id: userId,
    entry_type: input.entry_type,
    title,
    source,
    amount: input.amount,
    category,
    entry_date: input.entry_date,
    payment_method: paymentMethod,
    description,
    recurring_rule_id: current?.recurring_rule_id ?? null,
    occurrence_date: current?.occurrence_date ?? null,
    idempotency_key: current?.idempotency_key ?? crypto.randomUUID(),
    created_at: current?.created_at ?? now,
    updated_at: now,
  }
  await saveLocal('personal_finance_entries', entry)
  return { id: entry.id, recurring: false }
}

export async function saveRecurringRule(userId: string, rule: PersonalFinanceRecurringRule) {
  validateAmount(rule.amount)
  if (!isValidDate(rule.starts_on) || !isValidDate(rule.next_occurrence)) {
    throw new Error('Choose a valid start and next occurrence date.')
  }
  if (rule.next_occurrence < rule.starts_on) {
    throw new Error('The next occurrence must be on or after the schedule start date.')
  }
  if (rule.ends_on && (!isValidDate(rule.ends_on) || rule.ends_on < rule.starts_on)) {
    throw new Error('Choose an end date on or after the first occurrence.')
  }
  const current = await readLocal<PersonalFinanceRecurringRule>('personal_finance_recurring_rules', rule.id, userId)
  const now = new Date().toISOString()
  await saveLocal('personal_finance_recurring_rules', {
    ...rule,
    title: validateText(rule.title, 'a title', 160),
    category: validateText(rule.category, 'a category', 100),
    payment_method: validateText(rule.payment_method, 'a payment method', 80),
    source: rule.entry_type === 'income' ? validateText(rule.source ?? '', 'an income source', 120) : null,
    description: rule.description?.trim() || null,
    updated_at: now,
    created_at: current?.created_at ?? rule.created_at,
  })
}

export async function savePersonalFinanceBudget(userId: string, input: Omit<PersonalFinanceBudget, 'user_id' | 'created_at' | 'updated_at'>) {
  const category = validateText(input.category, 'a category', 100)
  validateAmount(input.amount)
  if (!isValidDate(input.month_start) || !input.month_start.endsWith('-01')) {
    throw new Error('Choose a valid month for this budget.')
  }
  const current = await readLocal<PersonalFinanceBudget>('personal_finance_budgets', input.id, userId)
  const now = new Date().toISOString()
  await saveLocal('personal_finance_budgets', {
    ...input,
    user_id: userId,
    category,
    created_at: current?.created_at ?? now,
    updated_at: now,
  })
}

export async function saveSavingsGoal(userId: string, input: Omit<SavingsGoal, 'user_id' | 'created_at' | 'updated_at'>) {
  const name = validateText(input.name, 'a goal name', 160)
  validateAmount(input.target_amount)
  if (input.target_date && !isValidDate(input.target_date)) throw new Error('Choose a valid target date.')
  const current = await readLocal<SavingsGoal>('savings_goals', input.id, userId)
  const now = new Date().toISOString()
  await saveLocal('savings_goals', {
    ...input,
    user_id: userId,
    name,
    created_at: current?.created_at ?? now,
    updated_at: now,
  })
}

export async function saveSavingsContribution(
  userId: string,
  input: Omit<SavingsGoalContribution, 'user_id' | 'created_at' | 'updated_at' | 'idempotency_key'>,
) {
  validateAmount(input.amount)
  if (!isValidDate(input.contribution_date)) throw new Error('Choose a valid contribution date.')
  const current = await readLocal<SavingsGoalContribution>('savings_goal_contributions', input.id, userId)
  const now = new Date().toISOString()
  await saveLocal('savings_goal_contributions', {
    ...input,
    user_id: userId,
    notes: input.notes?.trim() || null,
    idempotency_key: current?.idempotency_key ?? crypto.randomUUID(),
    created_at: current?.created_at ?? now,
    updated_at: now,
  })
}

export async function deletePersonalFinanceRecord(
  table: typeof FINANCE_STORES[number],
  id: string,
  userId: string,
) {
  await removeLocal(table, id, userId)
}
