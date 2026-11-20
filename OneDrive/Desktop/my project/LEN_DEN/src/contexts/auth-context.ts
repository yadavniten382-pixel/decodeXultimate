import { createContext } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import type { Profile } from '../types/database.types'

export type AuthState = 'loading' | 'online-authenticated' | 'offline-authenticated' | 'signed-out'
export type AuthUser = Pick<User, 'id' | 'user_metadata'> & Partial<Pick<User, 'email'>>

export type AuthContextValue = {
  user: AuthUser | null
  session: Session | null
  authState: AuthState
  localSecurityState: 'loading' | 'disabled' | 'locked' | 'unlocked'
  localSecurityError: string | null
  profile: Profile | null
  loading: boolean
  authError: string | null
  profileError: string | null
  isRecoverySession: boolean
  isConfigured: boolean
  configError: string | null
  signOut: () => Promise<boolean>
  enableLocalPin: (pin: string) => Promise<void>
  unlockLocalPin: (pin: string) => Promise<void>
  changeLocalPin: (currentPin: string, newPin: string) => Promise<void>
  lockLocalPin: () => void
  resetLocalPin: () => Promise<void>
  clearRecoverySession: () => void
}

export const AuthContext = createContext<AuthContextValue | null>(null)
