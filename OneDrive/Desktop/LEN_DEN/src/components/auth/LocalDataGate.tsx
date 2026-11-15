import { useEffect, useState, type FormEvent } from 'react'
import { AuthFrame } from './AuthFrame'
import { Button } from '../ui/Button'
import { useAuth } from '../../hooks/useAuth'

export function LocalDataGate() {
  const { localSecurityError, unlockLocalPin, resetLocalPin } = useAuth()
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(localSecurityError ?? '')
  const [online, setOnline] = useState(navigator.onLine)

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

  async function handleUnlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await unlockLocalPin(pin)
    } catch (unlockError) {
      setError(unlockError instanceof Error ? unlockError.message : 'Could not unlock local data.')
    } finally {
      setBusy(false)
    }
  }

  async function handleReset() {
    if (!online || busy) return
    if (!window.confirm(
      'Resetting the forgotten PIN permanently deletes this device’s encrypted data, including unsynchronized changes. You will be signed out and must reconnect to restore data from Supabase. Continue?',
    )) return
    setBusy(true)
    setError('')
    try {
      await resetLocalPin()
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : 'Could not reset local data protection.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthFrame
      intro="This account’s financial records are encrypted on this device. Unlock them with your local PIN."
      title="Unlock your local account"
    >
      {error && <p className="auth-alert" role="alert">{error}</p>}
      <form className="auth-form" onSubmit={(event) => void handleUnlock(event)}>
        <label className="field">
          <span className="field__label">Local PIN</span>
          <input
            autoComplete="off"
            className="field__input"
            inputMode="numeric"
            maxLength={64}
            minLength={8}
            onChange={(event) => setPin(event.target.value)}
            pattern="[0-9]{8,64}"
            required
            type="password"
            value={pin}
          />
        </label>
        <Button disabled={busy} type="submit">{busy ? 'Unlocking…' : 'Unlock local data'}</Button>
      </form>
      <div className="settings-signout">
        <Button disabled={!online || busy} onClick={() => void handleReset()} variant="secondary">
          {online ? 'Forgot PIN? Reset local data' : 'Reset requires an internet connection'}
        </Button>
      </div>
    </AuthFrame>
  )
}
