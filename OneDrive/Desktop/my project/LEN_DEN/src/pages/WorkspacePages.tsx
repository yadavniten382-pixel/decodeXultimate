import { useEffect, useState } from 'react'
import { ArrowDownLeft, ArrowRight, ArrowUpRight, KeyRound, Trash2, Users } from 'lucide-react'
import type { PasskeyListItem } from '@supabase/supabase-js'
import { Link, useNavigate, useOutletContext } from 'react-router-dom'
import { demoPeople, demoTransactions } from '../data/demo'
import { Card } from '../components/ui/Card'
import { formatCurrency } from '../lib/formatCurrency'
import { useAuth } from '../hooks/useAuth'
import { Button } from '../components/ui/Button'
import { deletePasskey, getAuthErrorMessage, listPasskeys, registerPasskey, renamePasskey } from '../services/auth.service'
import type { LayoutContext } from '../types/layout.types'
import { PeopleManagementPage } from '../components/people/PeopleManagementPage'
import { MoneyManagementPage } from '../components/transactions/MoneyManagementPage'
import { ReminderManagementPage } from '../components/reminders/ReminderManagementPage'
import { requireSupabase } from '../lib/supabase'
import { cacheRemote, getLocalSettings, hasPendingLocalChanges, isNetworkFailure, saveLocalSettings } from '../services/local/offline.local'

function PageIntro({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) {
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p className="page-heading__description">{description}</p>
      </div>
      <span className="demo-label"><span /> DEMO DATA</span>
    </div>
  )
}

function DemoEmptyNote({ children }: { children: string }) {
  return <p className="demo-empty-note">{children}</p>
}

function TechnicalSupportCard() {
  return (
    <Card className="settings-support">
      <div>
        <h2>Technical support</h2>
        <p>Contact Niten Yadav for help with LEN_DEN.</p>
      </div>
      <dl>
        <div><dt>Name</dt><dd>Niten Yadav</dd></div>
        <div>
          <dt>WhatsApp</dt>
          <dd>
            <a href="https://wa.me/9779801972382" rel="noreferrer" target="_blank">+977-9801972382</a>
            <span> · </span>
            <a href="https://wa.me/917870075693" rel="noreferrer" target="_blank">+91-7870075693</a>
          </dd>
        </div>
        <div><dt>Email</dt><dd><a href="mailto:nitenydv382@gmail.com">nitenydv382@gmail.com</a></dd></div>
      </dl>
    </Card>
  )
}

export function PeoplePage() {
  const { demoMode } = useOutletContext<LayoutContext>()
  if (!demoMode) return <PeopleManagementPage />

  return (
    <div className="page-stack">
      <PageIntro description="The people you share the little things with." eyebrow="YOUR CIRCLE" title="People" />
      <DemoEmptyNote>These profiles are sample data. Adding or editing people isn’t connected yet.</DemoEmptyNote>
      <div className="people-grid">
        {demoPeople.map((person) => (
          <Card className="person-card" key={`${person.name}-${person.direction}-${person.amount}`}>
            <div className="person-card__top">
              <span className={`avatar avatar--${person.initials.toLowerCase()}`}>{person.initials}</span>
              <span className={`status status--${person.direction}`}>{person.direction === 'lent' ? 'Owes you' : 'You owe'}</span>
            </div>
            <h2>{person.name}</h2>
            <p>{person.note}</p>
            <div className="person-card__balance">
              <span>Open balance</span>
              <strong className={person.direction === 'lent' ? 'positive' : 'pending'}>{formatCurrency(person.amount)}</strong>
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}

function MoneyPage({ direction }: { direction: 'lent' | 'borrowed' }) {
  const { demoMode } = useOutletContext<LayoutContext>()
  if (!demoMode) {
    return <MoneyManagementPage direction={direction} />
  }

  const isLent = direction === 'lent'
  const items = demoTransactions.filter((transaction) => transaction.direction === direction)
  const amount = isLent ? 4820 : 1250
  return (
    <div className="page-stack">
      <PageIntro
        description={isLent ? 'A clear view of what friends and family owe you.' : 'Keep track of what you owe, without the guesswork.'}
        eyebrow={isLent ? 'ON THE WAY BACK' : 'YOUR SIDE OF THE LEDGER'}
        title={isLent ? 'Money lent' : 'Money borrowed'}
      />
      <DemoEmptyNote>All amounts below are illustrative sample data, not real balances.</DemoEmptyNote>
      <Card className="balance-banner">
        <div>
          <span className="balance-banner__label">{isLent ? 'Total owed to you' : 'Total you owe'}</span>
          <strong className={isLent ? 'positive' : 'pending'}>{formatCurrency(amount)}</strong>
          <span className="balance-banner__sub">{items.length} recent examples shown</span>
        </div>
        <span className={`balance-banner__icon${isLent ? ' balance-banner__icon--positive' : ''}`}>
          {isLent ? <ArrowUpRight size={24} /> : <ArrowDownLeft size={24} />}
        </span>
      </Card>
      <Card className="data-card">
        <h2 className="data-card__title">Recent {isLent ? 'loans' : 'borrowed amounts'}</h2>
        <TransactionTable items={items} />
      </Card>
    </div>
  )
}

export function LentPage() {
  return <MoneyPage direction="lent" />
}

export function BorrowedPage() {
  return <MoneyPage direction="borrowed" />
}

function TransactionTable({ items = demoTransactions }: { items?: typeof demoTransactions }) {
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr><th>Person</th><th>Details</th><th>Date</th><th>Amount</th><th>Status</th></tr>
        </thead>
        <tbody>
          {items.map((transaction) => (
            <tr key={transaction.id}>
              <td><span className="table-person"><span className={`avatar avatar--${transaction.initials.toLowerCase()}`}>{transaction.initials}</span>{transaction.person}</span></td>
              <td>{transaction.detail}</td>
              <td>{transaction.date}</td>
              <td className={transaction.direction === 'lent' ? 'positive' : 'pending'}>{formatCurrency(transaction.amount)}</td>
              <td><span className={`status status--${transaction.status.toLowerCase().replace(' ', '-')}`}>{transaction.status}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mobile-transaction-list">
        {items.map((transaction) => (
          <div className="transaction-row" key={transaction.id}>
            <span className={`avatar avatar--${transaction.initials.toLowerCase()}`}>{transaction.initials}</span>
            <div className="transaction-row__person"><p>{transaction.person}</p><span>{transaction.detail} · {transaction.date}</span></div>
            <div className="transaction-row__amount"><p className={transaction.direction === 'lent' ? 'positive' : 'pending'}>{formatCurrency(transaction.amount)}</p><span className={`status status--${transaction.status.toLowerCase().replace(' ', '-')}`}>{transaction.status}</span></div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function TransactionsPage() {
  const { demoMode } = useOutletContext<LayoutContext>()
  if (!demoMode) {
    return <MoneyManagementPage direction={null} />
  }

  return (
    <div className="page-stack">
      <PageIntro description="A simple timeline of shared money moments." eyebrow="THE FULL PICTURE" title="Transactions" />
      <DemoEmptyNote>This is a sample activity list. No transaction data is saved or synced.</DemoEmptyNote>
      <Card className="data-card">
        <header className="data-card__header">
          <h2 className="data-card__title">All activity</h2>
          <span className="table-filter">All types <ArrowRight size={14} /></span>
        </header>
        <TransactionTable />
      </Card>
    </div>
  )
}

export function RemindersPage() {
  const { demoMode } = useOutletContext<LayoutContext>()
  return <ReminderManagementPage demoMode={demoMode} />
}

export function SettingsPage() {
  const { demoMode } = useOutletContext<LayoutContext>()
  if (!demoMode) return <AccountSettingsPage />

  return (
    <div className="page-stack">
      <PageIntro description="A few thoughtful touches to make LEN_DEN feel like yours." eyebrow="YOUR PREFERENCES" title="Settings" />
      <DemoEmptyNote>Settings are shown as a preview. Preferences are not saved yet.</DemoEmptyNote>
      <Card className="settings-card">
        <div className="settings-avatar"><span className="avatar">NY</span><div><h2>Niten Yadav</h2><p>Personal account · Demo profile</p></div></div>
        <div className="settings-section">
          <div><h3>Display name</h3><p>How your name appears in the workspace.</p></div>
          <span className="settings-value">Niten Yadav</span>
        </div>
        <div className="settings-section">
          <div><h3>Currency</h3><p>Used to display amounts in the app.</p></div>
          <span className="settings-value">NPR · रु</span>
        </div>
        <div className="settings-section">
          <div><h3>Reminders</h3><p>Preview gentle reminders for due dates.</p></div>
          <span className="settings-value"><span className="toggle-preview" /> On</span>
        </div>
      </Card>
      <TechnicalSupportCard />
      <div className="settings-next"><Users size={18} /><span>Account settings and sync status are available after sign-in.</span><Link to="/login">Sign in preview <ArrowRight size={14} /></Link></div>
    </div>
  )
}

function AccountSettingsPage() {
  const {
    user,
    profile,
    profileError,
    signOut,
    localSecurityState,
    enableLocalPin,
    changeLocalPin,
    lockLocalPin,
  } = useAuth()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [language, setLanguage] = useState('en')
  const [timezone, setTimezone] = useState('Asia/Kathmandu')
  const [preferencesBusy, setPreferencesBusy] = useState(false)
  const [preferencesError, setPreferencesError] = useState('')
  const [preferencesNotice, setPreferencesNotice] = useState('')
  const [passkeys, setPasskeys] = useState<PasskeyListItem[]>([])
  const [passkeyNames, setPasskeyNames] = useState<Record<string, string>>({})
  const [passkeysLoading, setPasskeysLoading] = useState(true)
  const [passkeysBusy, setPasskeysBusy] = useState(false)
  const [passkeysError, setPasskeysError] = useState('')
  const [passkeysNotice, setPasskeysNotice] = useState('')
  const [newPasskeyName, setNewPasskeyName] = useState('This device')
  const [localPin, setLocalPin] = useState('')
  const [localPinConfirmation, setLocalPinConfirmation] = useState('')
  const [currentLocalPin, setCurrentLocalPin] = useState('')
  const [newLocalPin, setNewLocalPin] = useState('')
  const [newLocalPinConfirmation, setNewLocalPinConfirmation] = useState('')
  const [localPinBusy, setLocalPinBusy] = useState(false)
  const [localPinError, setLocalPinError] = useState('')
  const [localPinNotice, setLocalPinNotice] = useState('')
  const fullName: string = profile?.full_name ?? String(user?.user_metadata.full_name ?? 'Your account')
  const userId = user?.id

  useEffect(() => {
    let active = true
    if (!userId) return () => { active = false }
    listPasskeys().then((items) => {
      if (active) {
        setPasskeys(items)
        setPasskeyNames(Object.fromEntries(items.map((item) => [item.id, item.friendly_name ?? 'Passkey'])))
      }
    }).catch((loadError) => {
      if (active) setPasskeysError(getAuthErrorMessage(loadError, 'Could not load your passkeys.'))
    }).finally(() => {
      if (active) setPasskeysLoading(false)
    })
    return () => { active = false }
  }, [userId])

  useEffect(() => {
    let active = true
    if (!user) return () => { active = false }
    void (async () => {
      try {
        if (!navigator.onLine || await hasPendingLocalChanges(user.id, ['user_settings'])) {
          const cached = await getLocalSettings(user.id)
          if (!active) return
          setLanguage(cached?.language ?? 'en')
          setTimezone(cached?.timezone ?? 'Asia/Kathmandu')
          return
        }
        const { data, error: settingsError } = await requireSupabase()
          .from('user_settings')
          .select('language, timezone')
          .eq('user_id', user.id)
          .maybeSingle()
        if (!active) return
        if (settingsError) {
          setPreferencesError(settingsError.message)
          return
        }
        setLanguage(data?.language ?? 'en')
        setTimezone(data?.timezone ?? 'Asia/Kathmandu')
        if (data) await cacheRemote('user_settings', user.id, [{ ...data, id: user.id, user_id: user.id }])
      } catch (settingsError) {
        if (active && isNetworkFailure(settingsError)) {
          try {
            const cached = await getLocalSettings(user.id)
            if (!active) return
            setLanguage(cached?.language ?? 'en')
            setTimezone(cached?.timezone ?? 'Asia/Kathmandu')
          } catch (cacheError) {
            if (active) setPreferencesError(cacheError instanceof Error ? cacheError.message : 'Could not load preferences from this device.')
          }
        } else if (active) setPreferencesError(settingsError instanceof Error ? settingsError.message : 'Could not load preferences.')
      }
    })()
    return () => { active = false }
  }, [user?.id])

  async function savePreferences() {
    if (!user || preferencesBusy) return
    setPreferencesBusy(true)
    setPreferencesError('')
    setPreferencesNotice('')
    try {
      if (!navigator.onLine) {
        await saveLocalSettings(user.id, { language, timezone })
        setPreferencesNotice('Preferences saved on this device. They have not synchronized.')
        return
      }
      const { error: saveError } = await requireSupabase().from('user_settings').upsert({
        user_id: user.id,
        language,
        timezone,
      }, { onConflict: 'user_id' })
      if (saveError) {
        if (!isNetworkFailure(saveError)) throw saveError
        await saveLocalSettings(user.id, { language, timezone })
        setPreferencesNotice('Connection lost. Preferences saved on this device; they have not synchronized.')
        return
      }
      await saveLocalSettings(user.id, { language, timezone }, 'synced')
      setPreferencesNotice('Language and timezone preferences saved.')
    } catch (saveError) {
      if (user && isNetworkFailure(saveError)) {
        try {
          await saveLocalSettings(user.id, { language, timezone })
          setPreferencesNotice('Connection lost. Preferences saved on this device; they have not synchronized.')
        } catch (localSaveError) {
          setPreferencesError(localSaveError instanceof Error ? localSaveError.message : 'Could not save preferences on this device.')
        }
      } else {
        setPreferencesError(saveError instanceof Error ? saveError.message : 'Could not save preferences.')
      }
    } finally {
      setPreferencesBusy(false)
    }
  }

  async function handleSignOut() {
    setBusy(true)
    setError('')
    try {
      const signedOut = await signOut()
      if (!signedOut) return
      navigate('/login', { replace: true })
    } catch (signOutError) {
      setError(getAuthErrorMessage(signOutError, 'Could not sign out. Please try again.'))
    } finally {
      setBusy(false)
    }
  }

  async function handleEnableLocalPin() {
    if (localPin !== localPinConfirmation) {
      setLocalPinError('The PIN entries do not match.')
      return
    }
    setLocalPinBusy(true)
    setLocalPinError('')
    setLocalPinNotice('')
    try {
      await enableLocalPin(localPin)
      setLocalPin('')
      setLocalPinConfirmation('')
      setLocalPinNotice('This device’s financial data is encrypted and protected by your local PIN.')
    } catch (pinError) {
      setLocalPinError(pinError instanceof Error ? pinError.message : 'Could not protect local data.')
    } finally {
      setLocalPinBusy(false)
    }
  }

  async function handleChangeLocalPin() {
    if (newLocalPin !== newLocalPinConfirmation) {
      setLocalPinError('The new PIN entries do not match.')
      return
    }
    setLocalPinBusy(true)
    setLocalPinError('')
    setLocalPinNotice('')
    try {
      await changeLocalPin(currentLocalPin, newLocalPin)
      setCurrentLocalPin('')
      setNewLocalPin('')
      setNewLocalPinConfirmation('')
      setLocalPinNotice('Your local PIN has been changed.')
    } catch (pinError) {
      setLocalPinError(pinError instanceof Error ? pinError.message : 'Could not change the local PIN.')
    } finally {
      setLocalPinBusy(false)
    }
  }

  async function refreshPasskeys() {
    const items = await listPasskeys()
    setPasskeys(items)
    setPasskeyNames(Object.fromEntries(items.map((item) => [item.id, item.friendly_name ?? 'Passkey'])))
  }

  async function handleRegisterPasskey() {
    const friendlyName = newPasskeyName.trim()
    if (!friendlyName || friendlyName.length > 120) {
      setPasskeysError('Enter a passkey name between 1 and 120 characters.')
      return
    }
    setPasskeysBusy(true)
    setPasskeysError('')
    setPasskeysNotice('')
    try {
      const passkey = await registerPasskey()
      try {
        await renamePasskey(passkey.id, friendlyName)
        setPasskeysNotice('Passkey added. Your device may use biometrics or its screen-lock PIN to verify you.')
      } catch (renameError) {
        setPasskeysError(`Passkey was added, but its name could not be saved: ${getAuthErrorMessage(renameError, 'Please try renaming it below.')}`)
      }
      try {
        await refreshPasskeys()
      } catch (refreshError) {
        setPasskeysError(`Passkey was added, but the list could not be refreshed: ${getAuthErrorMessage(refreshError, 'Reload Settings to see it.')}`)
      }
    } catch (registerError) {
      setPasskeysError(getAuthErrorMessage(registerError, 'Could not add a passkey. Check your Supabase passkey setup and try again.'))
    } finally {
      setPasskeysBusy(false)
    }
  }

  async function handleRenamePasskey(passkeyId: string) {
    const friendlyName = passkeyNames[passkeyId]?.trim() ?? ''
    if (!friendlyName || friendlyName.length > 120) {
      setPasskeysError('Enter a passkey name between 1 and 120 characters.')
      return
    }
    setPasskeysBusy(true)
    setPasskeysError('')
    setPasskeysNotice('')
    try {
      await renamePasskey(passkeyId, friendlyName)
      setPasskeysNotice('Passkey name updated.')
    } catch (renameError) {
      setPasskeysError(getAuthErrorMessage(renameError, 'Could not rename this passkey.'))
      setPasskeysBusy(false)
      return
    }
    try {
      await refreshPasskeys()
    } catch (refreshError) {
      setPasskeysError(`Passkey name was saved, but the list could not be refreshed: ${getAuthErrorMessage(refreshError, 'Reload Settings to see the update.')}`)
    } finally {
      setPasskeysBusy(false)
    }
  }

  async function handleDeletePasskey(passkeyId: string) {
    if (!window.confirm('Remove this passkey from your LEN_DEN account? You will no longer be able to sign in with it.')) return
    setPasskeysBusy(true)
    setPasskeysError('')
    setPasskeysNotice('')
    try {
      await deletePasskey(passkeyId)
      setPasskeysNotice('Passkey removed.')
    } catch (deleteError) {
      setPasskeysError(getAuthErrorMessage(deleteError, 'Could not remove this passkey.'))
      setPasskeysBusy(false)
      return
    }
    try {
      await refreshPasskeys()
    } catch (refreshError) {
      setPasskeysError(`Passkey was removed, but the list could not be refreshed: ${getAuthErrorMessage(refreshError, 'Reload Settings to see the update.')}`)
    } finally {
      setPasskeysBusy(false)
    }
  }

  return (
    <div className="page-stack">
      <PageIntro description="Manage your account and sign-in session." eyebrow="YOUR ACCOUNT" title="Settings" />
      {profileError && <p className="auth-alert" role="alert">{profileError}</p>}
      <Card className="settings-card">
        <div className="settings-avatar">
          <span className="avatar">{fullName.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'U'}</span>
          <div><h2>{fullName}</h2><p>{user?.email}</p></div>
        </div>
        <div className="settings-section">
          <div><h3>Currency</h3><p>Default display currency for Nepal.</p></div>
          <span className="settings-value">NPR · रु</span>
        </div>
        <div className="settings-section settings-section--editable">
          <div><h3>Message language</h3><p>Used for generated WhatsApp messages and reminder rules.</p></div>
          <select aria-label="Message language" className="field__input settings-preference-input" onChange={(event) => setLanguage(event.target.value)} value={language}><option value="en">English</option><option value="ne">नेपाली</option></select>
        </div>
        <div className="settings-section settings-section--editable">
          <div><h3>Timezone</h3><p>Used for reminder dates and scheduled times.</p></div>
          <select aria-label="Timezone" className="field__input settings-preference-input" onChange={(event) => setTimezone(event.target.value)} value={timezone}><option value="Asia/Kathmandu">Asia/Kathmandu</option><option value="Asia/Kolkata">Asia/Kolkata</option><option value="UTC">UTC</option></select>
        </div>
        {preferencesError && <p className="auth-alert" role="alert">{preferencesError}</p>}
        {preferencesNotice && <p className="people-notice" role="status">{preferencesNotice}</p>}
        <div className="settings-preferences-save"><Button disabled={preferencesBusy} onClick={() => void savePreferences()} variant="secondary">{preferencesBusy ? 'Saving…' : 'Save preferences'}</Button></div>
        <section aria-labelledby="settings-local-pin-heading" className="settings-passkeys">
          <div className="settings-passkeys__heading">
            <span className="settings-passkeys__icon"><KeyRound size={18} /></span>
            <div>
              <h3 id="settings-local-pin-heading">Local data PIN</h3>
              <p>Encrypts this account’s offline records on this device. Use at least 8 digits. The PIN is never stored.</p>
            </div>
          </div>
          {localSecurityState === 'disabled' ? (
            <div className="auth-form">
              <label className="field">
                <span className="field__label">Create PIN</span>
                <input autoComplete="new-password" className="field__input" inputMode="numeric" maxLength={64} minLength={8} onChange={(event) => setLocalPin(event.target.value)} pattern="[0-9]{8,64}" type="password" value={localPin} />
              </label>
              <label className="field">
                <span className="field__label">Confirm PIN</span>
                <input autoComplete="new-password" className="field__input" inputMode="numeric" maxLength={64} minLength={8} onChange={(event) => setLocalPinConfirmation(event.target.value)} pattern="[0-9]{8,64}" type="password" value={localPinConfirmation} />
              </label>
              <Button disabled={localPinBusy || !localPin || !localPinConfirmation} onClick={() => void handleEnableLocalPin()} type="button">
                {localPinBusy ? 'Encrypting local data…' : 'Enable PIN protection'}
              </Button>
            </div>
          ) : localSecurityState === 'unlocked' ? (
            <div className="auth-form">
              <p className="people-notice" role="status">Local data is encrypted and unlocked.</p>
              <label className="field">
                <span className="field__label">Current PIN</span>
                <input autoComplete="current-password" className="field__input" inputMode="numeric" maxLength={64} minLength={8} onChange={(event) => setCurrentLocalPin(event.target.value)} pattern="[0-9]{8,64}" type="password" value={currentLocalPin} />
              </label>
              <label className="field">
                <span className="field__label">New PIN</span>
                <input autoComplete="new-password" className="field__input" inputMode="numeric" maxLength={64} minLength={8} onChange={(event) => setNewLocalPin(event.target.value)} pattern="[0-9]{8,64}" type="password" value={newLocalPin} />
              </label>
              <label className="field">
                <span className="field__label">Confirm new PIN</span>
                <input autoComplete="new-password" className="field__input" inputMode="numeric" maxLength={64} minLength={8} onChange={(event) => setNewLocalPinConfirmation(event.target.value)} pattern="[0-9]{8,64}" type="password" value={newLocalPinConfirmation} />
              </label>
              <Button disabled={localPinBusy || !currentLocalPin || !newLocalPin || !newLocalPinConfirmation} onClick={() => void handleChangeLocalPin()} type="button">
                {localPinBusy ? 'Changing PIN…' : 'Change local PIN'}
              </Button>
              <Button disabled={localPinBusy} onClick={lockLocalPin} variant="secondary">Lock local data now</Button>
            </div>
          ) : (
            <p className="settings-passkeys__empty">Local data protection is locked.</p>
          )}
          {localPinError && <p className="auth-alert" role="alert">{localPinError}</p>}
          {localPinNotice && <p className="people-notice" role="status">{localPinNotice}</p>}
        </section>
        <section aria-labelledby="settings-passkeys-heading" className="settings-passkeys">
          <div className="settings-passkeys__heading">
            <span className="settings-passkeys__icon"><KeyRound size={18} /></span>
            <div>
              <h3 id="settings-passkeys-heading">Passkeys</h3>
              <p>Sign in using a device passkey. Your device decides whether to verify with biometrics, a PIN, or another supported method.</p>
            </div>
          </div>
          {passkeysLoading ? <p className="settings-passkeys__empty">Loading passkeys…</p> : passkeys.length === 0 && !passkeysError ? <p className="settings-passkeys__empty">No passkeys are registered yet.</p> : (
            <div className="settings-passkeys__list">
              {passkeys.map((passkey) => (
                <div className="settings-passkeys__item" key={passkey.id}>
                  <label>
                    <span className="sr-only">Passkey name</span>
                    <input aria-label="Passkey name" className="field__input" maxLength={120} onChange={(event) => setPasskeyNames((current) => ({ ...current, [passkey.id]: event.target.value }))} value={passkeyNames[passkey.id] ?? ''} />
                  </label>
                  <Button disabled={passkeysBusy} onClick={() => void handleRenamePasskey(passkey.id)} size="sm" variant="secondary">Save name</Button>
                  <Button aria-label={`Remove ${passkeyNames[passkey.id] ?? 'passkey'}`} disabled={passkeysBusy} onClick={() => void handleDeletePasskey(passkey.id)} size="sm" variant="ghost"><Trash2 size={16} /></Button>
                  <small>Added {new Date(passkey.created_at).toLocaleDateString()}</small>
                </div>
              ))}
            </div>
          )}
          <div className="settings-passkeys__add">
            <input aria-label="New passkey name" className="field__input" maxLength={120} onChange={(event) => setNewPasskeyName(event.target.value)} placeholder="Passkey name" value={newPasskeyName} />
            <Button disabled={passkeysBusy} onClick={() => void handleRegisterPasskey()} variant="secondary">{passkeysBusy ? 'Please wait…' : 'Add passkey'}</Button>
          </div>
          {passkeysError && <p className="auth-alert" role="alert">{passkeysError}</p>}
          {passkeysNotice && <p className="people-notice" role="status">{passkeysNotice}</p>}
          <p className="settings-passkeys__help">Passkeys also require passkey authentication to be enabled in the Supabase project, with the correct website origin and WebAuthn RP ID configured. Use HTTPS in production.</p>
        </section>
        <div className="settings-signout">
          <div><h3>Sign out</h3><p>End this session on this device.</p></div>
          <Button disabled={busy} onClick={handleSignOut} variant="secondary">{busy ? 'Signing out…' : 'Sign out'}</Button>
        </div>
        {error && <p className="auth-alert" role="alert">{error}</p>}
      </Card>
      <TechnicalSupportCard />
      <div className="settings-next"><Users size={18} /><span>Your private account is separate from all sample demo data.</span><Link to="/demo">Open demo preview <ArrowRight size={14} /></Link></div>
    </div>
  )
}
