import type { AuthError } from '@supabase/supabase-js'
import { requireSupabase } from '../lib/supabase'

type SignUpInput = {
  fullName: string
  email: string
  phone?: string
  password: string
}

export async function signUp(input: SignUpInput) {
  const { data, error } = await requireSupabase().auth.signUp({
    email: input.email.trim(),
    password: input.password,
    options: {
      data: {
        full_name: input.fullName.trim(),
        ...(input.phone?.trim() ? { phone: input.phone.trim() } : {}),
      },
      emailRedirectTo: `${window.location.origin}/dashboard`,
    },
  })

  if (error) throw error
  if (data.user?.identities?.length === 0) {
    throw new Error('An account with this email already exists.')
  }
  return data
}

export async function signIn(email: string, password: string) {
  const { data, error } = await requireSupabase().auth.signInWithPassword({
    email: email.trim(),
    password,
  })
  if (error) throw error
  return data
}

export async function signInWithPasskey() {
  const { data, error } = await requireSupabase().auth.signInWithPasskey()
  if (error) throw error
  return data
}

export async function registerPasskey() {
  const { data, error } = await requireSupabase().auth.registerPasskey()
  if (error) throw error
  return data
}

export async function listPasskeys() {
  const { data, error } = await requireSupabase().auth.passkey.list()
  if (error) throw error
  return data
}

export async function renamePasskey(passkeyId: string, friendlyName: string) {
  const { data, error } = await requireSupabase().auth.passkey.update({ passkeyId, friendlyName })
  if (error) throw error
  return data
}

export async function deletePasskey(passkeyId: string) {
  const { error } = await requireSupabase().auth.passkey.delete({ passkeyId })
  if (error) throw error
}

export async function signOut() {
  const { error } = await requireSupabase().auth.signOut({ scope: 'local' })
  if (error) throw error
}

export async function sendPasswordReset(email: string) {
  const { error } = await requireSupabase().auth.resetPasswordForEmail(email.trim(), {
    redirectTo: `${window.location.origin}/reset-password`,
  })
  if (error) throw error
}

export async function updatePassword(password: string) {
  const { data, error } = await requireSupabase().auth.updateUser({ password })
  if (error) throw error
  return data
}

export function getAuthErrorMessage(error: unknown, fallback = 'Something went wrong. Please try again.') {
  const authError = error as Partial<AuthError> | null
  const code = typeof authError?.code === 'string' ? authError.code.toLowerCase() : ''
  const message = typeof authError?.message === 'string' ? authError.message.toLowerCase() : ''

  if (code === 'passkey_disabled') {
    return 'Passkey sign-in is not enabled for this Supabase project yet. Enable passkeys in the project Auth settings and configure its WebAuthn domain and allowed origins.'
  }
  if (code === 'error_ceremony_aborted') {
    return 'Passkey sign-in was cancelled. Try again when you are ready.'
  }
  if (code === 'error_invalid_domain' || code === 'error_invalid_rp_id') {
    return 'The passkey website configuration does not match this site. Check the Supabase WebAuthn RP ID and allowed origins.'
  }
  if (code === 'webauthn_challenge_expired') {
    return 'The passkey request expired. Start sign-in again.'
  }
  if (code === 'webauthn_credential_exists') {
    return 'This passkey is already registered to the account.'
  }
  if (code === 'webauthn_credential_not_found') {
    return 'This passkey is not registered to the account. Try another passkey or sign in with your password.'
  }
  if (message.includes('does not support webauthn') || message.includes('secure context')) {
    return 'Passkeys need a compatible browser and a secure connection (HTTPS, or localhost for development).'
  }
  if (code === 'invalid_credentials' || message.includes('invalid login credentials')) {
    return 'Email or password is incorrect. Please check and try again.'
  }
  if (code === 'email_not_confirmed' || message.includes('email not confirmed')) {
    return 'Please verify your email using the link we sent before signing in.'
  }
  if (code === 'user_already_exists' || message.includes('already registered') || message.includes('already been registered') || message.includes('already exists')) {
    return 'An account with this email already exists. Try signing in instead.'
  }
  if (code === 'weak_password' || message.includes('password should be') || message.includes('weak password')) {
    return 'Choose a stronger password with at least 8 characters.'
  }
  if (code === 'otp_expired' || code === 'flow_state_expired' || message.includes('expired') || message.includes('invalid recovery')) {
    return 'This recovery link is invalid or has expired. Request a new password reset link.'
  }
  if (code === 'over_request_rate_limit' || authError?.status === 429) {
    return 'Too many attempts. Please wait a few minutes and try again.'
  }
  if (error instanceof TypeError || message.includes('fetch') || message.includes('network')) {
    return 'Could not reach Supabase. Check your internet connection and project configuration.'
  }
  return fallback
}
