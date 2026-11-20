import { requireSupabase } from '../lib/supabase'
import type { Profile } from '../types/database.types'
import { cacheRemote, isNetworkFailure, readLocal } from './local/offline.local'

export async function getProfile(userId: string): Promise<Profile | null> {
  if (!navigator.onLine) return readLocal<Profile & { user_id: string }>('profiles', userId, userId)
  try {
    const { data, error } = await requireSupabase()
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle()
    if (error) throw error
    if (data) await cacheRemote('profiles', userId, [{ ...data, user_id: userId }])
    return data
  } catch (error) {
    if (isNetworkFailure(error)) return readLocal<Profile & { user_id: string }>('profiles', userId, userId)
    throw error
  }
}
