import { requireSupabase } from '../lib/supabase'
import type { PeopleActivityFilter, PeopleDashboardSummary, PeopleSort, PersonInput, PersonPayment, PersonSummary } from '../types/people.types'
import { listPaymentHistory } from './financial.service'
import {
  cacheRemote,
  deleteLocalPerson,
  getLocalPeopleDashboardSummary,
  getLocalPersonSummary,
  hasPendingLocalChanges,
  isNetworkFailure,
  listLocalPeople,
  listLocalPersonTransactions,
  readLocalForOnline,
  removeLocal,
  saveLocal,
  upsertLocalPerson,
} from './local/offline.local'
import type { Database } from '../types/database.types'
import type { StoreName } from '../lib/db/schema'

type PersonRow = Database['public']['Tables']['people']['Row']
const LOCAL_PEOPLE_STORES: StoreName[] = ['people', 'transactions', 'payments', 'payment_audit']

export async function listPeople(
  userId: string,
  search: string,
  activity: PeopleActivityFilter,
  sort: PeopleSort,
  page: number,
  pageSize: number,
) {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, LOCAL_PEOPLE_STORES)) {
    return listLocalPeople(userId, search, activity, sort, page, pageSize)
  }
  try {
    const { data, error } = await requireSupabase().rpc('get_people_summaries', {
      p_search: search.trim(),
      p_activity: activity,
      p_sort: sort,
      p_page: page,
      p_page_size: pageSize,
    })
    if (error) throw error
    const rows = data ?? []
    await cacheRemote('people', userId, rows)
    return { people: rows, totalCount: rows[0]?.total_count ?? 0 }
  } catch (error) {
    if (isNetworkFailure(error)) return listLocalPeople(userId, search, activity, sort, page, pageSize)
    throw error
  }
}

export async function getPerson(personId: string, userId: string): Promise<PersonSummary | null> {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, LOCAL_PEOPLE_STORES)) {
    return getLocalPersonSummary(userId, personId)
  }
  try {
    const { data, error } = await requireSupabase().rpc('get_people_summaries', {
      p_person_id: personId,
      p_page: 1,
      p_page_size: 1,
    })
    if (error) throw error
    if (data?.[0]) await cacheRemote('people', userId, data)
    return data?.[0] ?? null
  } catch (error) {
    if (isNetworkFailure(error)) return getLocalPersonSummary(userId, personId)
    throw error
  }
}

export async function getPeopleDashboardSummary(userId: string): Promise<PeopleDashboardSummary> {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, LOCAL_PEOPLE_STORES)) {
    return getLocalPeopleDashboardSummary(userId)
  }
  try {
    const { data, error } = await requireSupabase().rpc('get_people_dashboard_summary')
    if (error) throw error
    const rows = data ?? []
    const first = rows[0]
    return {
      totalPeople: first?.total_people ?? 0,
      peopleWithReceivable: first?.people_with_receivable ?? 0,
      peopleWithPayable: first?.people_with_payable ?? 0,
      recentlyAdded: rows.flatMap((row) => (
        row.recent_person_id && row.recent_person_full_name && row.recent_person_created_at
          ? [{
              id: row.recent_person_id,
              full_name: row.recent_person_full_name,
              phone: row.recent_person_phone,
              created_at: row.recent_person_created_at,
            }]
          : []
      )),
    }
  } catch (error) {
    if (isNetworkFailure(error)) return getLocalPeopleDashboardSummary(userId)
    throw error
  }
}

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, '\\$&')
}

function normalizePhone(value: string | null | undefined) {
  return (value ?? '').replace(/\D/g, '')
}

function validatePerson(input: PersonInput): PersonInput {
  const fullName = input.full_name.trim()
  const phone = input.phone.trim()
  const digits = normalizePhone(phone)
  if (!fullName) throw new Error('Enter the person’s full name.')
  if (fullName.length > 120) throw new Error('Name must be 120 characters or fewer.')
  if (!/^\+?[0-9\s().-]+$/.test(phone) || digits.length < 7 || digits.length > 15) {
    throw new Error('Enter a valid phone number with 7 to 15 digits.')
  }
  if ((input.address?.length ?? 0) > 240) throw new Error('Address must be 240 characters or fewer.')
  if ((input.notes?.length ?? 0) > 2000) throw new Error('Notes must be 2,000 characters or fewer.')

  return {
    full_name: fullName,
    phone,
    address: input.address?.trim() || null,
    notes: input.notes?.trim() || null,
  }
}

async function hasDuplicate(input: PersonInput, userId: string, excludeId?: string) {
  const { data, error } = await requireSupabase()
    .from('people')
    .select('id, full_name, phone')
    .eq('user_id', userId)
    .ilike('full_name', escapeLike(input.full_name))
    .limit(50)

  if (error) throw error
  return data?.some((person) => (
    person.id !== excludeId &&
    person.full_name.trim().toLocaleLowerCase() === input.full_name.trim().toLocaleLowerCase() &&
    normalizePhone(person.phone) === normalizePhone(input.phone)
  )) ?? false
}

export async function savePerson(input: PersonInput, userId: string, personId?: string) {
  const validInput = validatePerson(input)
  const newRecordId = personId ?? crypto.randomUUID()
  if (!navigator.onLine) return upsertLocalPerson(userId, validInput, personId)
  if (personId) {
    const cached = await readLocalForOnline<PersonRow>('people', personId, userId)
    if (cached?.sync_status === 'pending' && cached.server_id === null) {
      return upsertLocalPerson(userId, validInput, personId)
    }
  }
  try {
    if (await hasDuplicate(validInput, userId, personId)) {
      throw new Error('A person with this name and phone number already exists.')
    }

    const supabase = requireSupabase()
    if (personId) {
      const { data, error } = await supabase
        .from('people')
        .update(validInput)
        .eq('id', personId)
        .eq('user_id', userId)
        .select('*')
        .maybeSingle()
      if (error) throw error
      if (!data) throw new Error('This person could not be found in your account.')
      await cacheRemote('people', userId, [data])
      await saveLocal('people', data, 'synced')
      return data
    }

    const { data, error } = await supabase
      .from('people')
      .insert({ ...validInput, id: newRecordId, user_id: userId })
      .select('*')
      .single()
    if (error) throw error
    await cacheRemote('people', userId, [data])
    return data
  } catch (error) {
    if (isNetworkFailure(error)) return upsertLocalPerson(userId, validInput, personId, newRecordId)
    throw error
  }
}

export async function deletePerson(personId: string, userId: string) {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, LOCAL_PEOPLE_STORES)) {
    return deleteLocalPerson(userId, personId)
  }
  const supabase = requireSupabase()
  const { count, error: countError } = await supabase
    .from('transactions')
    .select('id', { count: 'exact', head: true })
    .eq('person_id', personId)
    .eq('user_id', userId)

  if (countError) throw countError
  if (count && count > 0) {
    throw new Error('This person has financial history and cannot be deleted. Their records have been kept.')
  }

  const { data, error } = await supabase.rpc('delete_sync_record', {
    p_table_name: 'people',
    p_record_id: personId,
  })
  if (error?.code === '23503' || error?.message.includes('financial history')) {
    throw new Error('This person has financial history and cannot be deleted. Their records have been kept.')
  }
  if (error) throw error
  if (!data) throw new Error('This person could not be found in your account.')
  const cached = await readLocalForOnline<PersonRow>('people', personId, userId)
  if (cached) await removeLocal('people', personId, userId, 'synced')
}

export async function listPersonTransactions(personId: string, userId: string) {
  if (!navigator.onLine || await hasPendingLocalChanges(userId, LOCAL_PEOPLE_STORES)) {
    return listLocalPersonTransactions(userId, personId)
  }
  try {
    const { data, error } = await requireSupabase()
      .from('transactions')
      .select('id, transaction_type, amount, description, transaction_date, due_date, notes, created_at, user_id, person_id, updated_at')
      .eq('person_id', personId)
      .eq('user_id', userId)
      .order('transaction_date', { ascending: false })
      .order('created_at', { ascending: false })
    if (error) throw error
    await cacheRemote('transactions', userId, data ?? [])
    return data ?? []
  } catch (error) {
    if (isNetworkFailure(error)) return listLocalPersonTransactions(userId, personId)
    throw error
  }
}

export async function listPersonPayments(personId: string, userId: string) {
  const payments = await listPaymentHistory({
    search: '',
    dateFrom: '',
    dateTo: '',
    paymentMethod: '',
    sort: 'date_desc',
  }, { personId, userId })
  return payments as PersonPayment[]
}
