import { useState, type FormEvent } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AuthFrame } from '../components/auth/AuthFrame'
import { Button } from '../components/ui/Button'
import { Field } from '../components/ui/Field'
import { useAuth } from '../hooks/useAuth'
import { getAuthErrorMessage, signIn, signInWithPasskey, signUp } from '../services/auth.service'

type AuthPageProps = {
  mode: 'login' | 'signup'
}

function PasswordField({
  autoComplete,
  label,
  name,
  placeholder,
}: {
  autoComplete: string
  label: string
  name: string
  placeholder: string
}) {
  const [visible, setVisible] = useState(false)

  return (
    <label className="field auth-password-field" htmlFor={name}>
      <span className="field__label">{label}</span>
      <span className="auth-password-field__control">
        <input
          autoComplete={autoComplete}
          className="field__input"
          id={name}
          minLength={8}
          name={name}
          placeholder={placeholder}
          required
          type={visible ? 'text' : 'password'}
        />
        <button
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          className="auth-password-field__toggle"
          onClick={() => setVisible((current) => !current)}
          type="button"
        >
          {visible ? <EyeOff aria-hidden="true" size={17} /> : <Eye aria-hidden="true" size={17} />}
        </button>
      </span>
    </label>
  )
}

export function AuthPage({ mode }: AuthPageProps) {
  const [message, setMessage] = useState('')
  const [messageType, setMessageType] = useState<'error' | 'success'>('error')
  const [busy, setBusy] = useState(false)
  const navigate = useNavigate()
  const location = useLocation()
  const { isConfigured, configError, authError } = useAuth()
  const isSignup = mode === 'signup'

  function getReturnPath() {
    const from = (location.state as { from?: { pathname?: string; search?: string; hash?: string } } | null)?.from
    const pathname = from?.pathname
    if (!from || !pathname?.startsWith('/') || pathname.startsWith('//')) return '/dashboard'
    return `${pathname}${from.search ?? ''}${from.hash ?? ''}`
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setMessage('')
    if (!isConfigured) {
      setMessage(configError ?? 'Supabase is not configured.')
      return
    }

    const formData = new FormData(event.currentTarget)
    const email = String(formData.get('email') ?? '')
    const password = String(formData.get('password') ?? '')
    setBusy(true)
    try {
      if (isSignup) {
        const fullName = String(formData.get('fullName') ?? '').trim()
        const phone = String(formData.get('phone') ?? '').trim()
        const confirmPassword = String(formData.get('confirmPassword') ?? '')
        if (!fullName) {
          setMessage('Enter your full name.')
          return
        }
        if (password !== confirmPassword) {
          setMessage('Your passwords do not match.')
          return
        }
        const result = await signUp({ fullName, email, password, phone })
        if (result.session) {
          navigate(getReturnPath(), { replace: true })
        } else {
          setMessageType('success')
          setMessage('Account created. Check your email to verify your address before signing in.')
        }
      } else {
        await signIn(email, password)
        navigate(getReturnPath(), { replace: true })
      }
    } catch (error) {
      setMessageType('error')
      setMessage(getAuthErrorMessage(error, isSignup
        ? 'We could not create your account. Please try again.'
        : 'We could not sign you in. Please try again.'))
    } finally {
      setBusy(false)
    }
  }

  async function handlePasskeySignIn() {
    setMessage('')
    if (!isConfigured) {
      setMessage(configError ?? 'Supabase is not configured.')
      return
    }

    setBusy(true)
    try {
      await signInWithPasskey()
      navigate(getReturnPath(), { replace: true })
    } catch (error) {
      setMessageType('error')
      setMessage(getAuthErrorMessage(error, 'Passkey sign-in failed. Try again or sign in with your password.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthFrame
      intro={isSignup ? 'A calmer way to keep track of the money you share.' : 'Sign in to your private LEN_DEN account.'}
      title={isSignup ? 'Make money moments simpler.' : 'Welcome back.'}
    >
      {configError && <p className="auth-alert" role="alert">{configError}</p>}
      {authError && <p className="auth-alert" role="alert">{authError}</p>}
      {message && <p aria-live="polite" className={messageType === 'success' ? 'auth-success' : 'auth-alert'} role={messageType === 'error' ? 'alert' : 'status'}>{message}</p>}
      <form className="auth-form" onSubmit={handleSubmit}>
          {isSignup && <Field autoComplete="name" label="Full name" name="fullName" placeholder="Niten Yadav" required />}
          {isSignup && <Field autoComplete="tel" label="Phone number (optional)" name="phone" placeholder="+977 98XXXXXXXX" type="tel" />}
          <Field autoComplete="email" label="Email address" name="email" placeholder="you@example.com" required type="email" />
          <PasswordField autoComplete={isSignup ? 'new-password' : 'current-password'} label="Password" name="password" placeholder="At least 8 characters" />
          {isSignup && <PasswordField autoComplete="new-password" label="Confirm password" name="confirmPassword" placeholder="Enter your password again" />}
          {!isSignup && <div className="auth-forgot"><Link to="/forgot-password">Forgot password?</Link></div>}
          <Button className="auth-submit" disabled={busy || !isConfigured} type="submit">
            {busy ? 'Please wait…' : isSignup ? 'Create account' : 'Sign in'}
          </Button>
      </form>
      {!isSignup && (
        <div className="auth-passkey">
          <span>or</span>
          <Button className="auth-submit" disabled={busy || !isConfigured} onClick={() => void handlePasskeySignIn()} type="button" variant="secondary">
            {busy ? 'Please wait…' : 'Sign in with a passkey'}
          </Button>
          <p>Use your device’s passkey prompt. Your device may verify you with biometrics, a screen-lock PIN, or another supported method.</p>
        </div>
      )}
      <p className="auth-switch">
        {isSignup ? 'Already have an account?' : 'New to LEN_DEN?'}{' '}
        <Link to={isSignup ? '/login' : '/signup'}>{isSignup ? 'Sign in' : 'Create an account'}</Link>
      </p>
      <p className="auth-switch auth-demo-link">Just looking around? <Link to="/demo">Explore the separate demo</Link></p>
    </AuthFrame>
  )
}
