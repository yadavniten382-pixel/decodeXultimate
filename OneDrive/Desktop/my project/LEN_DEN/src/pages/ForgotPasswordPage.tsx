import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { AuthFrame } from '../components/auth/AuthFrame'
import { Button } from '../components/ui/Button'
import { Field } from '../components/ui/Field'
import { useAuth } from '../hooks/useAuth'
import { getAuthErrorMessage, sendPasswordReset } from '../services/auth.service'

export function ForgotPasswordPage() {
  const { isConfigured, configError } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (!isConfigured) {
      setError(configError ?? 'Supabase is not configured.')
      return
    }

    const email = String(new FormData(event.currentTarget).get('email') ?? '')
    setBusy(true)
    try {
      await sendPasswordReset(email)
      setSent(true)
    } catch (resetError) {
      setError(getAuthErrorMessage(resetError, 'Could not request a reset link. Please try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthFrame intro="Enter your account email and we’ll send a secure password reset link." title="Reset your password">
      {configError && <p className="auth-alert" role="alert">{configError}</p>}
      {error && <p className="auth-alert" role="alert">{error}</p>}
      {sent ? (
        <p className="auth-success" role="status">If an account exists for that email, a password reset link is on its way. Check your inbox.</p>
      ) : (
        <form className="auth-form" onSubmit={handleSubmit}>
          <Field autoComplete="email" label="Email address" name="email" placeholder="you@example.com" required type="email" />
          <Button className="auth-submit" disabled={busy || !isConfigured} type="submit">{busy ? 'Sending…' : 'Send reset link'}</Button>
        </form>
      )}
      <p className="auth-switch"><Link to="/login">Back to sign in</Link></p>
    </AuthFrame>
  )
}
