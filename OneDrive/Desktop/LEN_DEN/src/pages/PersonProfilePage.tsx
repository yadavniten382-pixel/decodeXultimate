import { useEffect, useState } from 'react'
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, Bell, MessageCircle, Pencil } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { PersonFormModal } from '../components/people/PersonFormModal'
import { Card } from '../components/ui/Card'
import { useAuth } from '../hooks/useAuth'
import { usePersonProfile } from '../hooks/usePeople'
import { formatCurrency } from '../lib/formatCurrency'
import { savePerson } from '../services/people.service'
import type { PersonInput } from '../types/people.types'
import { PaymentHistory } from '../components/transactions/PaymentHistory'
import { WhatsAppPreviewModal } from '../components/reminders/WhatsAppPreviewModal'
import {
  createTransactionMessage,
  getMessageLanguage,
  getPersonReminderPreferences,
  getReminderAccountSettings,
  listAllManagedTransactions,
  listMessageHistory,
  listReminders,
  listTransactionReminderPreferences,
  updatePersonReminderPreferences,
  updateTransactionReminderPreference,
} from '../services/reminders.service'
import type { MessageDraft, MessageHistoryRecord, ReminderView } from '../types/reminders.types'
import type { ManagedTransaction } from '../types/financial.types'
import { Button } from '../components/ui/Button'

function formatDate(value: string | null | undefined) {
  if (!value) return '—'
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(`${value.slice(0, 10)}T00:00:00`))
}

function SummaryCard({ label, value, tone = '' }: { label: string; value: number; tone?: string }) {
  return <Card className="person-summary-card"><span>{label}</span><strong className={tone}>{formatCurrency(value)}</strong></Card>
}

export function PersonProfilePage() {
  const { personId = '' } = useParams()
  const { user } = useAuth()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [notice, setNotice] = useState('')
  const profile = usePersonProfile(personId)
  const [reminders, setReminders] = useState<ReminderView[]>([])
  const [messages, setMessages] = useState<MessageHistoryRecord[]>([])
  const [openTransactions, setOpenTransactions] = useState<ManagedTransaction[]>([])
  const [preferences, setPreferences] = useState({ whatsapp_opted_out: false, automatic_reminders_enabled: false })
  const [transactionPreferences, setTransactionPreferences] = useState<Map<string, boolean>>(new Map())
  const [messageDraft, setMessageDraft] = useState<MessageDraft | null>(null)
  const [messagingError, setMessagingError] = useState('')
  const [messagingNotice, setMessagingNotice] = useState('')
  const [preferenceBusy, setPreferenceBusy] = useState(false)

  useEffect(() => {
    let active = true
    if (!user || !personId) return () => { active = false }
    Promise.all([
      listReminders(user.id),
      listMessageHistory(user.id, personId),
      listAllManagedTransactions(user.id),
      getPersonReminderPreferences(user.id, personId),
    ]).then(async ([allReminders, allMessages, allTransactions, nextPreferences]) => {
      const personTransactions = allTransactions.filter((transaction) => transaction.person_id === personId)
      const nextTransactionPreferences = await listTransactionReminderPreferences(user.id, personTransactions.map(({ id }) => id))
      if (!active) return
      setReminders(allReminders.filter((reminder) => reminder.person_id === personId))
      setMessages(allMessages)
      setOpenTransactions(personTransactions.filter((transaction) => transaction.remaining_balance > 0))
      setPreferences(nextPreferences)
      setTransactionPreferences(nextTransactionPreferences)
    }).catch((loadError: unknown) => {
      if (active) setMessagingError(loadError instanceof Error ? loadError.message : 'Could not load messaging history.')
    })
    return () => { active = false }
  }, [personId, user?.id])

  async function save(input: PersonInput) {
    if (!user || !profile.person) throw new Error('Sign in to edit this person.')
    await savePerson(input, user.id, profile.person.id)
    setEditing(false)
    setNotice('Person details updated.')
    profile.refresh()
  }

  async function sendWhatsApp() {
    if (!user || !profile.person) return
    if (!openTransactions.length) {
      setMessagingError('There is no outstanding transaction to include in a WhatsApp message.')
      return
    }
    setMessagingError('')
    try {
      const settings = await getReminderAccountSettings(user.id)
      setMessageDraft(createTransactionMessage(openTransactions[0], getMessageLanguage(settings.language)))
    } catch (loadError) {
      setMessagingError(loadError instanceof Error ? loadError.message : 'Could not prepare a WhatsApp message.')
    }
  }

  async function updatePreference(key: 'whatsapp_opted_out' | 'automatic_reminders_enabled', value: boolean) {
    if (!user || preferenceBusy) return
    setPreferenceBusy(true)
    setMessagingError('')
    try {
      const next = { ...preferences, [key]: value }
      await updatePersonReminderPreferences(user.id, personId, next)
      setPreferences(next)
      setMessagingNotice('Messaging preference saved.')
    } catch (saveError) {
      setMessagingError(saveError instanceof Error ? saveError.message : 'Could not save this messaging preference.')
    } finally {
      setPreferenceBusy(false)
    }
  }

  async function updateTransactionPreference(transactionId: string, enabled: boolean) {
    if (!user || preferenceBusy) return
    setPreferenceBusy(true)
    setMessagingError('')
    try {
      await updateTransactionReminderPreference(user.id, transactionId, enabled)
      setTransactionPreferences((current) => new Map(current).set(transactionId, enabled))
      setMessagingNotice('Transaction reminder preference saved.')
    } catch (saveError) {
      setMessagingError(saveError instanceof Error ? saveError.message : 'Could not save this transaction preference.')
    } finally {
      setPreferenceBusy(false)
    }
  }

  function refreshMessagingHistory() {
    if (!user) return
    Promise.all([listReminders(user.id), listMessageHistory(user.id, personId)]).then(([allReminders, nextMessages]) => {
      setReminders(allReminders.filter((reminder) => reminder.person_id === personId))
      setMessages(nextMessages)
    }).catch((loadError: unknown) => {
      setMessagingError(loadError instanceof Error ? loadError.message : 'Could not refresh messaging history.')
    })
  }

  if (profile.loading && !profile.person) {
    return <Card aria-live="polite" className="people-state"><span className="spinner" /><p>Loading person profile…</p></Card>
  }
  if (!profile.person || profile.error) {
    return (
      <div className="page-stack">
        <Link className="text-link people-back-link" to="/people"><ArrowLeft size={15} /> Back to people</Link>
        <Card className="people-state people-state--error"><h1>Person profile unavailable</h1><p role="alert">{profile.error ?? 'This person could not be found in your account.'}</p></Card>
      </div>
    )
  }

  const person = profile.person
  const lastTransaction = profile.transactions[0]?.transaction_date ?? null
  const lastPayment = profile.payments[0]?.payment_date ?? null
  const lastActivity = [lastTransaction, lastPayment].filter((date): date is string => Boolean(date)).sort().at(-1) ?? null

  return (
    <div className="page-stack">
      <Link className="text-link people-back-link" to="/people"><ArrowLeft size={15} /> Back to people</Link>
      <div className="page-heading people-heading">
        <div><div className="eyebrow">PERSON PROFILE</div><h1>{person.full_name}</h1><p className="page-heading__description">One profile for all activity with this person.</p></div>
        <div className="person-profile__actions">
          <Button onClick={() => navigate(`/reminders?person=${person.id}`)} variant="secondary"><Bell size={15} /> Create reminder</Button>
          <Button disabled={!person.phone || !openTransactions.length || preferences.whatsapp_opted_out} onClick={() => void sendWhatsApp()} variant="secondary"><MessageCircle size={15} /> Send WhatsApp</Button>
          <Button onClick={() => setEditing(true)} variant="secondary"><Pencil size={16} /> Edit person</Button>
        </div>
      </div>
      {notice && <p className="people-notice" role="status">{notice}</p>}
      {messagingNotice && <p className="people-notice" role="status">{messagingNotice}</p>}
      {messagingError && <p className="people-form__alert" role="alert">{messagingError}</p>}

      <Card className="person-information">
        <div className="person-information__heading">
          <div><h2>Personal information</h2><p>Added {formatDate(person.created_at)}</p></div>
          <span className="person-activity-date">Last activity: {formatDate(lastActivity)}</span>
        </div>
        <dl className="person-information__grid">
          <div><dt>Full name</dt><dd>{person.full_name}</dd></div>
          <div><dt>Phone number</dt><dd>{person.phone || '—'}</dd></div>
          <div><dt>Address</dt><dd>{person.address || '—'}</dd></div>
          <div className="person-information__notes"><dt>Notes</dt><dd>{person.notes || '—'}</dd></div>
        </dl>
      </Card>

      <section aria-label="Financial summary" className="person-summary-grid">
        <SummaryCard label="Total money lent" value={person.total_lent} />
        <SummaryCard label="Total money borrowed" value={person.total_borrowed} />
        <SummaryCard label="Total money received" value={person.total_received} />
        <SummaryCard label="Total money paid" value={person.total_paid} />
        <SummaryCard label="Remaining receivable" tone={person.remaining_receivable > 0 ? 'positive' : ''} value={person.remaining_receivable} />
        <SummaryCard label="Remaining payable" tone={person.remaining_payable > 0 ? 'pending' : ''} value={person.remaining_payable} />
      </section>

      <Card className="person-messaging-card">
        <header><div><h2>WhatsApp & reminder preferences</h2><p>A saved phone number does not mean someone has agreed to receive messages.</p></div></header>
        <label><input checked={preferences.whatsapp_opted_out} disabled={preferenceBusy} onChange={(event) => void updatePreference('whatsapp_opted_out', event.target.checked)} type="checkbox" /><span>Person has opted out of WhatsApp messages</span></label>
        <label><input checked={preferences.automatic_reminders_enabled} disabled={preferenceBusy || preferences.whatsapp_opted_out} onChange={(event) => void updatePreference('automatic_reminders_enabled', event.target.checked)} type="checkbox" /><span>Allow automatic reminders for this person</span></label>
        <small>{person.phone ? 'Phone number saved; WhatsApp reachability is not verified.' : 'Add a phone number before preparing WhatsApp messages.'}</small>
        {profile.transactions.map((transaction) => (
          <label key={transaction.id}><input
            checked={transactionPreferences.get(transaction.id) === true}
            disabled={preferenceBusy || preferences.whatsapp_opted_out || !preferences.automatic_reminders_enabled}
            onChange={(event) => void updateTransactionPreference(transaction.id, event.target.checked)}
            type="checkbox"
          /><span>Automatic reminders for {transaction.description}</span></label>
        ))}
      </Card>

      <Card className="person-history-card">
        <header className="section-heading person-history-card__heading"><div><h2>Reminder history</h2><p>{reminders.length} saved {reminders.length === 1 ? 'reminder' : 'reminders'}</p></div><Link className="text-link" to={`/reminders?person=${person.id}`}>Manage reminders</Link></header>
        {reminders.length ? <div className="person-messaging-list">{reminders.map((reminder) => <article key={reminder.id}><strong>{reminder.description}</strong><span>{formatDate(reminder.reminder_date)} · {reminder.reminder_time.slice(0, 5)} · {reminder.status} · {reminder.delivery_status}</span>{reminder.last_error && <small className="reminder-error">{reminder.last_error}</small>}</article>)}</div> : <p className="people-history-empty">No reminders for this person yet.</p>}
      </Card>

      <Card className="person-history-card">
        <header className="section-heading person-history-card__heading"><div><h2>Message history</h2><p>{messages.length} recorded messages</p></div></header>
        {messages.length ? <div className="person-messaging-list">{messages.map((message) => <article key={message.id}><strong>{message.message_type.replaceAll('_', ' ')}</strong><span>{formatDate(message.created_at)} · {message.delivery_status}{message.api_message_id ? ` · ${message.api_message_id}` : ''}</span><p>{message.message_content}</p>{message.failure_reason && <small className="reminder-error">{message.failure_reason}</small>}</article>)}</div> : <p className="people-history-empty">No messages have been initiated for this person.</p>}
        <Button className="person-messaging-refresh" onClick={refreshMessagingHistory} size="sm" variant="secondary">Refresh message history</Button>
      </Card>

      <Card className="person-history-card">
        <header className="section-heading person-history-card__heading"><div><h2>Transaction history</h2><p>{profile.transactions.length} recorded {profile.transactions.length === 1 ? 'transaction' : 'transactions'}</p></div></header>
        {profile.transactions.length ? (
          <div className="person-history-list">
            {profile.transactions.map((transaction) => {
              const isLent = transaction.transaction_type === 'lent'
              const DirectionIcon = isLent ? ArrowUpRight : ArrowDownLeft
              return (
                <article className="person-history-row" key={transaction.id}>
                  <span className={`person-history-row__icon${isLent ? ' person-history-row__icon--lent' : ''}`}><DirectionIcon size={17} /></span>
                  <div className="person-history-row__details">
                    <strong>{transaction.description}</strong>
                    <span>{isLent ? 'Money lent' : 'Money borrowed'} · {formatDate(transaction.transaction_date)}</span>
                    {transaction.notes && <small>{transaction.notes}</small>}
                  </div>
                  <strong className={isLent ? 'positive' : 'pending'}>{formatCurrency(transaction.amount)}</strong>
                </article>
              )
            })}
          </div>
        ) : <p className="people-history-empty">No transactions are recorded for this person yet.</p>}
      </Card>

      <Card className="person-history-card">
        <header className="section-heading person-history-card__heading"><div><h2>Payment history</h2><p>{profile.payments.length} recorded {profile.payments.length === 1 ? 'payment' : 'payments'}</p></div></header>
        <PaymentHistory onChanged={profile.refresh} personId={person.id} />
      </Card>

      {profile.error && <p className="people-form__alert" role="alert">{profile.error}</p>}
      {editing && <PersonFormModal onClose={() => setEditing(false)} onSave={save} person={person} />}
      {messageDraft && <WhatsAppPreviewModal draft={messageDraft} onClose={() => setMessageDraft(null)} onSent={() => { setMessageDraft(null); refreshMessagingHistory() }} />}
    </div>
  )
}
