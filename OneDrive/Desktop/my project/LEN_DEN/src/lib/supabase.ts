import { createClient } from '@supabase/supabase-js'
import type { Database } from '../types/database.types'

const syncSignals = new Map<string, AbortSignal>()

function syncAwareFetch(input: RequestInfo | URL, init?: RequestInit) {
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  const authorization = headers.get('authorization')
  const syncSignal = authorization ? syncSignals.get(authorization) : undefined
  const requestSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
  if (!syncSignal) return fetch(input, { ...init, signal: requestSignal })
  const controller = new AbortController()
  const abortFromSync = () => controller.abort(syncSignal.reason)
  syncSignal.addEventListener('abort', abortFromSync, { once: true })
  if (syncSignal.aborted) abortFromSync()
  const abortFromRequest = () => controller.abort(requestSignal?.reason)
  requestSignal?.addEventListener('abort', abortFromRequest, { once: true })
  if (requestSignal?.aborted) abortFromRequest()
  const timeout = window.setTimeout(
    () => controller.abort(new DOMException('The Supabase request timed out.', 'TimeoutError')),
    45_000,
  )
  return fetch(input, { ...init, signal: controller.signal }).finally(() => {
    window.clearTimeout(timeout)
    syncSignal.removeEventListener('abort', abortFromSync)
    requestSignal?.removeEventListener('abort', abortFromRequest)
  })
}

export function attachSyncAbortSignal(accessToken: string, signal: AbortSignal) {
  syncSignals.set(`Bearer ${accessToken}`, signal)
}

export function clearSyncAbortSignals(signal: AbortSignal) {
  for (const [token, activeSignal] of syncSignals) {
    if (activeSignal === signal) syncSignals.delete(token)
  }
}

function readSupabaseConfig() {
  const url = import.meta.env.VITE_SUPABASE_URL?.trim()
  const anonKey = (
    import.meta.env.VITE_SUPABASE_ANON_KEY ??
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
  )?.trim()
  const missing = [
    !url && 'VITE_SUPABASE_URL',
    !anonKey && 'VITE_SUPABASE_ANON_KEY or VITE_SUPABASE_PUBLISHABLE_KEY',
  ].filter(Boolean)

  if (missing.length > 0) {
    return {
      client: null,
      configured: false,
      error: `Supabase is not configured. Add ${missing.join(' and ')} to your .env file, then restart Vite.`,
    }
  }

  let parsedUrl: URL
  try {
    parsedUrl = new URL(url!)
  } catch {
    return {
      client: null,
      configured: false,
      error: 'Supabase URL is invalid. Check VITE_SUPABASE_URL in your .env file.',
    }
  }

  if (
    (parsedUrl.protocol !== 'https:' && parsedUrl.hostname !== 'localhost' && parsedUrl.hostname !== '127.0.0.1') ||
    !anonKey ||
    anonKey.length < 20 ||
    /your-|placeholder|example/i.test(anonKey)
  ) {
    return {
      client: null,
      configured: false,
      error: 'Supabase configuration is invalid. Check your project URL and anon key in .env.',
    }
  }

  const legacySessionKey = `sb-${parsedUrl.hostname.split('.')[0]}-auth-token`
  const legacySession = window.sessionStorage.getItem(legacySessionKey)
  if (!window.localStorage.getItem(legacySessionKey) && legacySession) {
    window.localStorage.setItem(legacySessionKey, legacySession)
    window.sessionStorage.removeItem(legacySessionKey)
  }

  return {
    client: createClient<Database>(url!, anonKey, {
      global: { fetch: syncAwareFetch },
      auth: {
        autoRefreshToken: true,
        detectSessionInUrl: true,
        persistSession: true,
        storage: window.localStorage,
      },
    }),
    configured: true,
    error: null,
  }
}

const config = readSupabaseConfig()

export const supabase = config.client
export const isSupabaseConfigured = config.configured
export const supabaseConfigError = config.error

export function requireSupabase() {
  if (!supabase) {
    throw new Error(supabaseConfigError ?? 'Supabase is not configured.')
  }
  return supabase
}
