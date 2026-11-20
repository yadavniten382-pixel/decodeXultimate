import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { getAuthErrorMessage, signOut as signOutService } from '../services/auth.service'
import { getProfile } from '../services/profile.service'
import { isSupabaseConfigured, requireSupabase, supabase, supabaseConfigError } from '../lib/supabase'
import type { Profile } from '../types/database.types'
import { AuthContext, type AuthContextValue, type AuthState, type AuthUser } from './auth-context'
import { pendingLocalCount } from '../lib/db/database'
import { clearAllLocalEncryptionKeys } from '../lib/db/local-encryption'
import {
  changeLocalPin as changeLocalPinService,
  enableLocalPin as enableLocalPinService,
  isLocalPinConfigured,
  lockLocalData,
  resetLocalPinAndData,
  unlockLocalPin as unlockLocalPinService,
} from '../services/local/local-security.service'

const RECOVERY_SESSION_KEY = 'len-den-password-recovery'
const OFFLINE_USER_KEY = 'len-den-offline-user-id'

function readOfflineUser(): AuthUser | null {
  const userId = window.localStorage.getItem(OFFLINE_USER_KEY)
  return userId ? { id: userId, user_metadata: {} } : null
}

function persistOfflineUser(user: AuthUser | null) {
  if (user) window.localStorage.setItem(OFFLINE_USER_KEY, user.id)
  else window.localStorage.removeItem(OFFLINE_USER_KEY)
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<import('@supabase/supabase-js').Session | null>(null)
  const [profileState, setProfileState] = useState<{
    userId: string
    profile: Profile | null
    error: string | null
  } | null>(null)
  const [loading, setLoading] = useState(isSupabaseConfigured)
  const [online, setOnline] = useState(() => navigator.onLine)
  const [offlineUser, setOfflineUser] = useState<AuthUser | null>(readOfflineUser)
  const [localSecurityOverride, setLocalSecurityOverride] = useState<{
    userId: string
    state: Exclude<AuthContextValue['localSecurityState'], 'loading'>
  } | null>(null)
  const previousAuthUserId = useRef<string | null>(null)
  const printFlowActive = useRef(false)
  const [authError, setAuthError] = useState<string | null>(null)
  const [isRecoverySession, setIsRecoverySession] = useState(
    () => sessionStorage.getItem(RECOVERY_SESSION_KEY) === 'true',
  )

  useEffect(() => {
    if (!supabase) return

    let active = true
    let receivedAuthEvent = false
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      receivedAuthEvent = true
      const nextUserId = nextSession?.user.id ?? null
      if (previousAuthUserId.current && previousAuthUserId.current !== nextUserId) {
        clearAllLocalEncryptionKeys()
        setLocalSecurityOverride(null)
      }
      previousAuthUserId.current = nextUserId
      if (nextSession?.user) {
        const nextUser = {
          id: nextSession.user.id,
          email: nextSession.user.email,
          user_metadata: nextSession.user.user_metadata,
        }
        persistOfflineUser(nextUser)
        setOfflineUser(nextUser)
      }
      if (active) setAuthError(null)
      if (event === 'PASSWORD_RECOVERY') {
        sessionStorage.setItem(RECOVERY_SESSION_KEY, 'true')
        if (active) setIsRecoverySession(true)
      } else if (event === 'SIGNED_OUT') {
        sessionStorage.removeItem(RECOVERY_SESSION_KEY)
        persistOfflineUser(null)
        setOfflineUser(null)
        clearAllLocalEncryptionKeys()
        setLocalSecurityOverride(null)
        if (active) setIsRecoverySession(false)
      }

      if (active) {
        setSession(nextSession)
        setLoading(false)
      }
    })

    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return
      if (!receivedAuthEvent) setSession(data.session)
      if (data.session?.user) {
        const nextUser = {
          id: data.session.user.id,
          email: data.session.user.email,
          user_metadata: data.session.user.user_metadata,
        }
        persistOfflineUser(nextUser)
        setOfflineUser(nextUser)
      }
      if (error) setAuthError(getAuthErrorMessage(error, 'Could not restore your sign-in session. Please sign in again.'))
      setLoading(false)
    }).catch(() => {
      if (!active) return
      setAuthError('Could not restore your sign-in session. Please check your connection and sign in again.')
      setLoading(false)
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  const user = session?.user ?? offlineUser
  const authState: AuthState = loading
    ? 'loading'
    : user
      ? session && online ? 'online-authenticated' : 'offline-authenticated'
      : 'signed-out'
  const userId = user?.id ?? null
  const localSecurityFromStorage = useMemo(() => {
    if (!userId) return { state: 'disabled' as const, error: null }
    try {
      return { state: isLocalPinConfigured(userId) ? 'locked' as const : 'disabled' as const, error: null }
    } catch (error) {
      return {
        state: 'locked' as const,
        error: error instanceof Error ? error.message : 'Could not load local security settings.',
      }
    }
  }, [userId])
  const resolvedLocalSecurityState = localSecurityOverride?.userId === userId
    ? localSecurityOverride.state
    : localSecurityFromStorage.state
  const localSecurityError = localSecurityOverride?.userId === userId ? null : localSecurityFromStorage.error
  const profile = profileState?.userId === userId ? profileState.profile : null
  const profileError = profileState?.userId === userId ? profileState.error : null

  useEffect(() => {
    const handleOnline = () => setOnline(true)
    const handleOffline = () => setOnline(false)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  useEffect(() => {
    if (!userId || resolvedLocalSecurityState !== 'unlocked') return
    const lock = () => {
      lockLocalData(userId)
      setLocalSecurityOverride({ userId, state: 'locked' })
    }
    const lockWhenHidden = () => {
      if (document.visibilityState === 'visible') {
        printFlowActive.current = false
      } else if (document.visibilityState === 'hidden' && !printFlowActive.current) {
        lock()
      }
    }
    const lockOnPageHide = () => {
      if (!printFlowActive.current) lock()
    }
    const startPrint = () => { printFlowActive.current = true }
    const endPrint = () => {
      printFlowActive.current = false
      if (document.visibilityState === 'hidden') lock()
    }
    document.addEventListener('visibilitychange', lockWhenHidden)
    window.addEventListener('pagehide', lockOnPageHide)
    window.addEventListener('len-den-print-start', startPrint)
    window.addEventListener('len-den-print-end', endPrint)
    return () => {
      document.removeEventListener('visibilitychange', lockWhenHidden)
      window.removeEventListener('pagehide', lockOnPageHide)
      window.removeEventListener('len-den-print-start', startPrint)
      window.removeEventListener('len-den-print-end', endPrint)
      printFlowActive.current = false
    }
  }, [resolvedLocalSecurityState, userId])

  useEffect(() => {
    let active = true
    if (!userId || !supabase || resolvedLocalSecurityState === 'locked') {
      return () => { active = false }
    }

    getProfile(userId).then((nextProfile) => {
      if (active) setProfileState({ userId, profile: nextProfile, error: null })
    }).catch(() => {
      if (active) {
        setProfileState({
          userId,
          profile: null,
          error: 'Your account profile could not be loaded. Please refresh or sign in again.',
        })
      }
    })

    return () => { active = false }
  }, [resolvedLocalSecurityState, userId])

  const signOut = useCallback(async () => {
    if (userId) {
      let pendingCount: number
      try {
        pendingCount = await pendingLocalCount(userId)
      } catch (error) {
        const detail = error instanceof Error ? ` (${error.message})` : ''
        if (!window.confirm(
          `LEN_DEN could not check this device for unsynchronized changes${detail}. Local data will be retained for this account, but signing out may leave changes unreviewed. Continue?`,
        )) return false
        pendingCount = 0
      }
      if (pendingCount > 0 && !window.confirm(
        `${pendingCount} offline change${pendingCount === 1 ? '' : 's'} have not been synchronized. They will remain on this device for this account, but signing out means they will not upload automatically. Continue?`,
      )) return false
    }
    await signOutService()
    persistOfflineUser(null)
    setOfflineUser(null)
    if (userId) lockLocalData(userId)
    return true
  }, [userId])

  const enablePin = useCallback(async (pin: string) => {
    if (!userId) throw new Error('Sign in before enabling a local PIN.')
    await enableLocalPinService(userId, pin)
    setLocalSecurityOverride({ userId, state: 'unlocked' })
  }, [userId])

  const unlockPin = useCallback(async (pin: string) => {
    if (!userId) throw new Error('Sign in before unlocking local data.')
    await unlockLocalPinService(userId, pin)
    setLocalSecurityOverride({ userId, state: 'unlocked' })
  }, [userId])

  const changePin = useCallback(async (currentPin: string, newPin: string) => {
    if (!userId) throw new Error('Sign in before changing the local PIN.')
    await changeLocalPinService(userId, currentPin, newPin)
  }, [userId])

  const lockPin = useCallback(() => {
    if (!userId) return
    lockLocalData(userId)
    setLocalSecurityOverride({ userId, state: 'locked' })
  }, [userId])

  const resetPin = useCallback(async () => {
    if (!userId) throw new Error('Sign in before resetting local data protection.')
    if (!navigator.onLine) throw new Error('Reconnect to the internet before resetting the local PIN and downloading account data again.')
    const { error } = await requireSupabase().from('profiles').select('id').eq('id', userId).maybeSingle()
    if (error) throw error
    await resetLocalPinAndData(userId)
    await signOutService()
    setLocalSecurityOverride({ userId, state: 'disabled' })
  }, [userId])

  const clearRecoverySession = useCallback(() => {
    sessionStorage.removeItem(RECOVERY_SESSION_KEY)
    setIsRecoverySession(false)
  }, [])

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        authState,
        localSecurityState: resolvedLocalSecurityState,
        localSecurityError,
        profile,
        loading,
        authError,
        profileError,
        isRecoverySession,
        isConfigured: isSupabaseConfigured,
        configError: supabaseConfigError,
        signOut,
        enableLocalPin: enablePin,
        unlockLocalPin: unlockPin,
        changeLocalPin: changePin,
        lockLocalPin: lockPin,
        resetLocalPin: resetPin,
        clearRecoverySession,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}
