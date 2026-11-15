import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AuthFrame } from '../components/auth/AuthFrame'
import { Button } from '../components/ui/Button'
import { Field } from '../components/ui/Field'
import { useAuth } from '../hooks/useAuth'
import { getAuthErrorMessage, updatePassword } from '../services/auth.service'

export function ResetPasswordPage() {
  const { user, isConfigured, configError, isRecoverySession, clearRecoverySession } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const recoveryIsValid = Boolean(user && isRecoverySession)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const formData = new FormData(event.currentTarget)
    const password = String(formData.get('password') ?? '')
    if (password !== formData.get('confirmPassword')) {
      setError('Your passwords do not match.')
      return
    }
    if (!recoveryIsValid) {
      setError('This recovery link is invalid or has expired. Request a new link.')
      return
    }

    setBusy(true)
    try {
      await updatePassword(password)
      clearRecoverySession()
      navigate('/dashboard', { replace: true })
    } catch (resetError) {
      setError(getAuthErrorMessage(resetError, 'Could not update your password. Request a new recovery link and try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthFrame intro="Choose a new password for your LEN_DEN account." title="Choose a new password">
      {configError && <p className="auth-alert" role="alert">{configError}</p>}
      {error && <p className="auth-alert" role="alert">{error}</p>}
      {recoveryIsValid && isConfigured ? (
        <form className="auth-form" onSubmit={handleSubmit}>
          <Field autoComplete="new-password" label="New password" minLength={8} name="password" placeholder="At least 8 characters" required type="password" />
          <Field autoComplete="new-password" label="Confirm new password" minLength={8} name="confirmPassword" placeholder="Enter it again" required type="password" />
          <Button className="auth-submit" disabled={busy} type="submit">{busy ? 'Updating…' : 'Update password'}</Button>
        </form>
      ) : (
        <div className="auth-invalid-link">
          <p>This recovery session is invalid or expired. Request a fresh reset link to continue.</p>
          <Link to="/forgot-password">Request a new link</Link>
        </div>
      )}
      <p className="auth-switch"><Link to="/login">Back to sign in</Link></p>
    </AuthFrame>
  )
}
