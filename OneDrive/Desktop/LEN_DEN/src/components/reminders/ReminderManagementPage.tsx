import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Bell, CalendarClock, CheckCircle2, Clock3, Eye, ExternalLink, Plus, RefreshCw, Send, Settings2, XCircle } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { createMessageText } from '../../lib/whatsapp'
import { formatCurrency } from '../../lib/formatCurrency'
import { listFinancialPeople } from '../../services/financial.service'
import {
  cancelReminder,
  createReminderMessage,
  getMessageLanguage,
  getReminderAccountSettings,
  getWhatsAppConfiguration,
  listAllManagedTransactions,
  listMessageHistory,
  listReminderRules,
  listReminders,
  retryReminder,
  saveReminder,
  saveReminderRule,
} from '../../services/reminders.service'
import type { ManagedTransaction, FinancialPerson } from '../../types/financial.types'
import type { MessageDraft, MessageLanguage, ReminderInput, ReminderRule, ReminderStatus, ReminderView } from '../../types/reminders.types'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Field } from '../ui/Field'
import { Modal } from '../ui/Modal'
import { WhatsAppPreviewModal } from './WhatsAppPreviewModal'

type Props = { demoMode?: boolean }

const RULE_DAYS = [-1, 0, 1, 3, 7]
const INITIAL_RULES = new Map<number, string>([[-1, '1 day before'], [0, 'On the due date'], [1, '1 day after'], [3, '3 days after'], [7, '7 days after']])

function localDateInZone(timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.year}-${values.month}-${values.day}`
}

function tomorrowInZone(timezone: string) {
  const current = localDateInZone(timezone)
  const date = new Date(`${current}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
    .format(new Date(`${value.slice(0, 10)}T00:00:00`))
}

function statusTitle(status: ReminderStatus) {
  return status === 'processing' ? 'Sending' : status.charAt(0).toUpperCase() + status.slice(1)
}

function statusClass(status: ReminderStatus) {
  return `status status--${status.replace('_', '-')}`
}

export function ReminderManagementPage({ demoMode = false }: Props) {
  const { user } = useAuth()
  const [searchParams] = useSearchParams()
  const initialPersonId = searchParams.get('person') ?? ''
  const [reminders, setReminders] = useState<ReminderView[]>([])
  const [people, setPeople] = useState<FinancialPerson[]>([])
  const [transactions, setTransactions] = useState<ManagedTransaction[]>([])
  const [rules, setRules] = useState<ReminderRule[]>([])
  const [language, setLanguage] = useState<MessageLanguage>('en')
  const [timezone, setTimezone] = useState('Asia/Kathmandu')
  const [apiConfigured, setApiConfigured] = useState(false)
  const [schedulerConfigured, setSchedulerConfigured] = useState(false)
  const [configurationError, setConfigurationError] = useState('')
  const [configuredLanguages, setConfiguredLanguages] = useState<string[]>([])
  const [messageCounts, setMessageCounts] = useState({ sent: 0, failed: 0 })
  const [filter, setFilter] = useState(searchParams.get('status') ?? 'all')
  const [editing, setEditing] = useState<ReminderView | null | undefined>(undefined)
  const [rescheduling, setRescheduling] = useState<ReminderView | null>(null)
  const [viewing, setViewing] = useState<ReminderView | null>(null)
  const [draft, setDraft] = useState<MessageDraft | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [refreshId, setRefreshId] = useState(0)
  const refresh = useCallback(() => setRefreshId((id) => id + 1), [])

  useEffect(() => {
    let active = true
    if (!user || demoMode) {
      setLoading(false)
      return () => { active = false }
    }

    setLoading(true)
    setError('')
    Promise.all([
      listReminders(user.id),
      listFinancialPeople(user.id),
      listAllManagedTransactions(user.id),
      listReminderRules(user.id),
      getReminderAccountSettings(user.id),
      listMessageHistory(user.id),
    ]).then(([nextReminders, nextPeople, nextTransactions, nextRules, settings, messages]) => {
      if (!active) return
      setReminders(nextReminders)
      setPeople(nextPeople)
      setTransactions(nextTransactions)
      setRules(nextRules)
      setLanguage(settings.language)
      setTimezone(settings.timezone)
      setMessageCounts({
        sent: messages.filter((message) => ['sent', 'delivered', 'read'].includes(message.delivery_status)).length,
        failed: messages.filter((message) => message.delivery_status === 'failed').length,
      })
    }).catch((loadError: unknown) => {
      if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load reminders.')
    }).finally(() => { if (active) setLoading(false) })

    getWhatsAppConfiguration()
      .then((configuration) => {
        if (active) {
          setConfigurationError('')
          setApiConfigured(configuration.configured)
          setSchedulerConfigured(configuration.scheduler_configured)
          setConfiguredLanguages(configuration.template_languages)
        }
      })
      .catch((configurationLoadError: unknown) => {
        if (active) {
          const reason = configurationLoadError instanceof Error ? ` ${configurationLoadError.message}` : ''
          setConfigurationError(`Official WhatsApp status could not be checked. Scheduled reminders and manual WhatsApp remain available.${reason}`)
        }
      })
    return () => { active = false }
  }, [demoMode, user?.id, refreshId])

  const today = localDateInZone(timezone)
  const shownReminders = useMemo(() => reminders.filter((reminder) => {
    if (filter === 'all') return true
    if (filter === 'upcoming') return reminder.status === 'pending' && reminder.reminder_date > today
    if (filter === 'today') return reminder.status === 'pending' && reminder.reminder_date === today
    if (filter === 'overdue') return reminder.status === 'pending' && reminder.reminder_date < today
    if (filter === 'completed') return ['sent', 'completed'].includes(reminder.status)
    return reminder.status === filter
  }), [filter, reminders, today])

  async function handleSave(input: ReminderInput, reminderId?: string) {
    if (!user) throw new Error('Sign in before saving a reminder.')
    await saveReminder(input, user.id, reminderId)
    setEditing(undefined)
    setRescheduling(null)
    setNotice(reminderId ? 'Reminder updated.' : 'Reminder scheduled.')
    refresh()
  }

  async function handleCancel(reminder: ReminderView) {
    if (!user || !window.confirm(`Cancel the reminder for ${reminder.person_name}?`)) return
    setBusyId(reminder.id)
    setError('')
    try {
      await cancelReminder(reminder, user.id)
      setNotice('Reminder cancelled.')
      refresh()
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : 'Could not cancel this reminder.')
    } finally {
      setBusyId('')
    }
  }

  async function handleRetry(reminder: ReminderView) {
    setBusyId(reminder.id)
    setError('')
    try {
      await retryReminder(reminder)
      setNotice('Retry request submitted. Check delivery status after the provider responds.')
      refresh()
    } catch (retryError) {
      setError(retryError instanceof Error ? retryError.message : 'Could not retry this reminder.')
    } finally {
      setBusyId('')
    }
  }

  function openReminderDraft(reminder: ReminderView) {
    const type = reminder.due_date && reminder.due_date < today ? 'overdue_reminder' : 'upcoming_reminder'
    setDraft(createReminderMessage(reminder, type, language))
  }

  async function updateRule(rule: ReminderRule | undefined, days: number, enabled: boolean) {
    if (!user) return
    if (enabled && (!apiConfigured || !schedulerConfigured || (rule?.channel ?? 'whatsapp') !== 'whatsapp')) {
      setError('Automatic sending needs the official WhatsApp API, approved templates, a configured scheduler, and a WhatsApp channel.')
      return
    }
    setBusyId(String(days))
    setError('')
    try {
      await saveReminderRule({
        days_from_due: days,
        reminder_time: rule?.reminder_time ?? '09:00',
        timezone,
        language: rule?.language ?? language,
        channel: 'whatsapp',
        enabled,
      }, user.id, rule?.id)
      setNotice(enabled ? 'Automatic reminder rule enabled.' : 'Automatic reminder rule disabled.')
      refresh()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not update this reminder rule.')
    } finally {
      setBusyId('')
    }
  }

  const count = (predicate: (reminder: ReminderView) => boolean) => reminders.filter(predicate).length
  const pending = (reminder: ReminderView) => reminder.status === 'pending' && reminder.remaining_balance > 0

  if (demoMode) {
    return (
      <div className="page-stack">
        <div className="page-heading"><div><div className="eyebrow">A FRIENDLY NUDGE</div><h1>Reminders</h1><p className="page-heading__description">Scheduled reminders and messaging history stay separate from demo data.</p></div><span className="demo-label"><span /> DEMO DATA</span></div>
        <Card className="people-state"><Bell size={20} /><h2>Reminder preview only</h2><p>Demo reminders are never saved, scheduled, or sent to real phone numbers. Sign in to create and manage reminders for your account.</p><Link to="/login">Sign in to schedule reminders</Link></Card>
      </div>
    )
  }

  return (
    <div className="page-stack">
      <div className="page-heading reminder-heading">
        <div><div className="eyebrow">WHATSAPP & SCHEDULING</div><h1>Reminders</h1><p className="page-heading__description">Create, review, and manage user-controlled reminders.</p></div>
        <Button onClick={() => setEditing(null)}><Plus size={16} /> Create reminder</Button>
      </div>
      {!apiConfigured && !configurationError && <p className="form-notice">Official WhatsApp is not configured. Scheduled automatic sending is off; manual preview and WhatsApp click-to-chat remain available.</p>}
      {apiConfigured && !schedulerConfigured && <p className="form-notice">Official WhatsApp is configured, but automatic reminders are not active until the server-side scheduler secret and schedule are configured.</p>}
      {apiConfigured && schedulerConfigured && <p className="form-notice">The scheduler secret is set. Confirm that Supabase Cron or your external scheduler is actively calling the reminder worker.</p>}
      {configurationError && <p className="form-notice" role="status">{configurationError}</p>}
      {notice && <p className="people-notice" role="status">{notice}</p>}
      {error && <p className="people-form__alert" role="alert">{error}</p>}
      <section aria-label="Reminder summary" className="reminder-summary">
        <SummaryCard icon={<CalendarClock size={17} />} label="Upcoming" value={count((item) => pending(item) && item.reminder_date > today)} />
        <SummaryCard icon={<Clock3 size={17} />} label="Due today" value={count((item) => pending(item) && item.reminder_date === today)} />
        <SummaryCard icon={<Bell size={17} />} label="Overdue" value={count((item) => pending(item) && item.reminder_date < today)} />
        <SummaryCard icon={<CheckCircle2 size={17} />} label="Successfully sent" value={messageCounts.sent} />
        <SummaryCard icon={<XCircle size={17} />} label="Failed messages" value={messageCounts.failed} />
      </section>

      <Card className="reminder-rules">
        <header><span><Settings2 size={17} /> Automatic reminder rules</span><small>{schedulerConfigured ? 'Off until individually enabled' : 'Scheduler setup required'}</small></header>
        <p>Rules only apply to outstanding transactions with a due date. A person’s opt-out and transaction preferences are respected. Enabling rules requires official API credentials and approved templates.</p>
        <div className="reminder-rules__list">
          {RULE_DAYS.map((days) => {
            const rule = rules.find((item) => item.days_from_due === days)
            return (
              <label className="reminder-rule" key={days}>
                <input checked={Boolean(rule?.enabled)} disabled={!apiConfigured || !schedulerConfigured || busyId === String(days)} onChange={(event) => void updateRule(rule, days, event.target.checked)} type="checkbox" />
                <span>{INITIAL_RULES.get(days)}</span>
                <small>{rule?.reminder_time.slice(0, 5) ?? '09:00'} · {rule?.language === 'ne' ? 'नेपाली' : 'English'}</small>
              </label>
            )
          })}
        </div>
      </Card>

      <Card className="reminder-toolbar">
        <label className="financial-filter"><span>Show reminders</span><select onChange={(event) => setFilter(event.target.value)} value={filter}>
          <option value="all">All reminders</option><option value="upcoming">Upcoming</option><option value="today">Due today</option><option value="overdue">Overdue</option><option value="completed">Completed</option><option value="failed">Failed</option><option value="cancelled">Cancelled</option>
        </select></label>
        <Button onClick={refresh} size="sm" variant="secondary"><RefreshCw size={14} /> Refresh</Button>
      </Card>

      {loading ? <Card className="people-state"><span className="spinner" /><p>Loading reminders…</p></Card> : shownReminders.length ? (
        <Card className="reminder-list">
          <div className="reminder-list__table-wrap">
            <table className="reminder-list__table">
              <thead><tr><th>Person</th><th>Transaction</th><th>Balance</th><th>Scheduled</th><th>Status</th><th>Delivery</th><th>Actions</th></tr></thead>
              <tbody>{shownReminders.map((reminder) => (
                <tr key={reminder.id}>
                  <td><strong>{reminder.person_name}</strong><small>{reminder.phone || 'No phone number'}</small></td>
                  <td><strong>{reminder.description}</strong><small>{reminder.transaction_type === 'lent' ? 'Money lent' : 'Money borrowed'} · due {formatDate(reminder.due_date ?? reminder.reminder_date)}</small></td>
                  <td>{formatCurrency(reminder.remaining_balance)}</td>
                  <td>{formatDate(reminder.reminder_date)}<small>{reminder.reminder_time.slice(0, 5)} · {reminder.timezone}</small></td>
                  <td><span className={statusClass(reminder.status)}>{statusTitle(reminder.status)}</span></td>
                  <td><span className={`status status--${reminder.delivery_status.replace('_', '-')}`}>{reminder.delivery_status.replace('_', ' ')}</span>{reminder.last_error && <small className="reminder-error">{reminder.last_error}</small>}</td>
                  <td><ReminderActions
                    busy={busyId === reminder.id}
                    onCancel={() => void handleCancel(reminder)}
                    onEdit={() => setEditing(reminder)}
                    onRetry={() => void handleRetry(reminder)}
                    onSend={() => openReminderDraft(reminder)}
                    onView={() => setViewing(reminder)}
                    onReschedule={() => setRescheduling(reminder)}
                    reminder={reminder}
                  /></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="reminder-list__mobile">{shownReminders.map((reminder) => (
            <article key={reminder.id}>
              <header><strong>{reminder.person_name}</strong><span className={statusClass(reminder.status)}>{statusTitle(reminder.status)}</span></header>
              <p>{reminder.description} · {formatCurrency(reminder.remaining_balance)}</p>
              <small>{reminder.phone || 'No phone number'} · {formatDate(reminder.reminder_date)} at {reminder.reminder_time.slice(0, 5)}</small>
              {reminder.last_error && <small className="reminder-error">{reminder.last_error}</small>}
              <ReminderActions busy={busyId === reminder.id} onCancel={() => void handleCancel(reminder)} onEdit={() => setEditing(reminder)} onRetry={() => void handleRetry(reminder)} onSend={() => openReminderDraft(reminder)} onView={() => setViewing(reminder)} onReschedule={() => setRescheduling(reminder)} reminder={reminder} />
            </article>
          ))}</div>
        </Card>
      ) : <Card className="people-state"><span className="people-state__icon"><Bell size={20} /></span><h2>{filter === 'all' ? 'No reminders yet' : `No ${filter} reminders`}</h2><p>Create a reminder for a specific transaction. Nothing is sent just by creating it.</p><Button onClick={() => setEditing(null)}><Plus size={15} /> Create reminder</Button></Card>}

      {editing !== undefined && user && (
        <ReminderForm
          initialPersonId={editing?.person_id ?? initialPersonId}
          apiConfigured={apiConfigured}
          language={language}
          configuredLanguages={configuredLanguages}
          onClose={() => setEditing(undefined)}
          onSave={(input) => handleSave(input, editing?.id)}
          people={people}
          reminder={editing ?? undefined}
          timezone={timezone}
          transactions={transactions}
        />
      )}
      {rescheduling && user && (
        <ReminderForm
          initialPersonId={rescheduling.person_id}
          apiConfigured={apiConfigured}
          language={language}
          configuredLanguages={configuredLanguages}
          onClose={() => setRescheduling(null)}
          onSave={(input) => handleSave(input)}
          people={people}
          reminder={rescheduling}
          reschedule
          timezone={timezone}
          transactions={transactions}
        />
      )}
      {viewing && <ReminderDetails reminder={viewing} onClose={() => setViewing(null)} />}
      {draft && <WhatsAppPreviewModal draft={draft} onClose={() => setDraft(null)} onSent={() => { setDraft(null); refresh() }} />}
    </div>
  )
}

function SummaryCard({ icon, label, value }: { icon: ReactNode; label: string; value: number }) {
  return <Card className="reminder-summary__card"><span>{icon}</span><small>{label}</small><strong>{value}</strong></Card>
}

function ReminderActions({
  reminder, busy, onEdit, onCancel, onSend, onRetry, onView, onReschedule,
}: {
  reminder: ReminderView
  busy: boolean
  onEdit: () => void
  onCancel: () => void
  onSend: () => void
  onRetry: () => void
  onView: () => void
  onReschedule: () => void
}) {
  return (
    <div className="reminder-actions">
      <Button disabled={busy} onClick={onView} size="sm" variant="ghost"><Eye size={13} /> View</Button>
      {reminder.status === 'pending' && <Button disabled={busy} onClick={onSend} size="sm" variant="secondary"><Send size={13} /> Send now</Button>}
      {reminder.status === 'pending' && <Button disabled={busy} onClick={onEdit} size="sm" variant="ghost">Edit / reschedule</Button>}
      {reminder.status === 'pending' && <Button disabled={busy} onClick={onCancel} size="sm" variant="ghost"><XCircle size={13} /> Cancel</Button>}
      {reminder.status === 'failed' && <Button disabled={busy} onClick={onRetry} size="sm" variant="secondary"><RefreshCw size={13} /> Retry</Button>}
      {reminder.status === 'failed' && <Button disabled={busy} onClick={onReschedule} size="sm" variant="ghost">Reschedule</Button>}
      {reminder.phone && reminder.status === 'pending' && <span className="visually-hidden"><ExternalLink /> Manual WhatsApp is available after preview.</span>}
    </div>
  )
}

function ReminderForm({
  reminder, people, transactions, language, timezone, initialPersonId, onClose, onSave, apiConfigured,
  configuredLanguages, reschedule = false,
}: {
  reminder?: ReminderView
  people: FinancialPerson[]
  transactions: ManagedTransaction[]
  apiConfigured: boolean
  language: MessageLanguage
  timezone: string
  initialPersonId: string
  configuredLanguages: string[]
  onClose: () => void
  onSave: (input: ReminderInput) => Promise<void>
  reschedule?: boolean
}) {
  const [personId, setPersonId] = useState(reminder?.person_id ?? initialPersonId)
  const [transactionId, setTransactionId] = useState(reminder?.transaction_id ?? '')
  const [date, setDate] = useState(reschedule ? tomorrowInZone(timezone) : reminder?.reminder_date ?? tomorrowInZone(timezone))
  const [time, setTime] = useState(reminder?.reminder_time.slice(0, 5) ?? '09:00')
  const [channel, setChannel] = useState<ReminderInput['channel']>(reminder?.channel ?? 'manual_whatsapp')
  const [selectedLanguage, setSelectedLanguage] = useState(reminder?.language ?? language)
  const [message, setMessage] = useState(reminder?.message ?? '')
  const [notes, setNotes] = useState(reminder?.notes ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const person = people.find((item) => item.id === personId)
  const availableTransactions = transactions.filter((item) => item.person_id === personId && item.remaining_balance > 0)
  const transaction = availableTransactions.find((item) => item.id === transactionId)

  useEffect(() => {
    if (transaction && !reminder) {
      setMessage(createMessageText(
        transaction.due_date && transaction.due_date < date ? 'overdue_reminder' : 'upcoming_reminder',
        {
          personName: transaction.person_name,
          transactionType: transaction.transaction_type,
          description: transaction.description,
          transactionAmount: Number(transaction.amount),
          transactionDate: transaction.transaction_date,
          dueDate: transaction.due_date,
          balance: Number(transaction.remaining_balance),
        },
        selectedLanguage,
      ))
    }
  }, [date, reminder, selectedLanguage, transaction])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError('')
    try {
      await onSave({
        person_id: personId,
        transaction_id: transactionId,
        reminder_date: date,
        reminder_time: time,
        timezone,
        channel,
        language: selectedLanguage,
        message,
        notes: notes.trim() || null,
      })
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save this reminder.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal description="Scheduling a reminder never sends a message immediately." onClose={() => saving ? undefined : onClose()} title={reschedule ? 'Reschedule reminder' : reminder ? 'Edit reminder' : 'Create reminder'}>
      <form className="financial-form" onSubmit={(event) => void submit(event)}>
        <label className="field" htmlFor="reminder-person"><span className="field__label">Person</span>
          <select className="field__input" id="reminder-person" onChange={(event) => { setPersonId(event.target.value); setTransactionId('') }} required value={personId}>
            <option value="">Select a person</option>{people.map((item) => <option key={item.id} value={item.id}>{item.full_name}</option>)}
          </select>
        </label>
        <p className="reminder-form__phone">{person?.phone ? `Phone: ${person.phone}` : 'No phone number is saved for this person.'}</p>
        <label className="field" htmlFor="reminder-transaction"><span className="field__label">Related transaction</span>
          <select className="field__input" id="reminder-transaction" onChange={(event) => setTransactionId(event.target.value)} required value={transactionId}>
            <option value="">Select an outstanding transaction</option>{availableTransactions.map((item) => <option key={item.id} value={item.id}>{item.description} · {formatCurrency(item.remaining_balance)} remaining</option>)}
          </select>
        </label>
        {transaction && <p className="form-notice">{transaction.transaction_type === 'lent' ? 'Money lent · outstanding receivable' : 'Money borrowed · outstanding payable'}: {formatCurrency(transaction.remaining_balance)}</p>}
        <div className="form-grid">
          <Field label="Reminder date" min={localDateInZone(timezone)} name="reminder-date" onChange={(event) => setDate(event.target.value)} required type="date" value={date} />
          <Field label={`Reminder time (${timezone})`} name="reminder-time" onChange={(event) => setTime(event.target.value)} required type="time" value={time} />
        </div>
        <div className="form-grid">
          <label className="field" htmlFor="reminder-channel"><span className="field__label">Channel</span>
            <select className="field__input" id="reminder-channel" onChange={(event) => setChannel(event.target.value as ReminderInput['channel'])} value={channel}>
              <option value="manual_whatsapp">Manual WhatsApp</option><option disabled={!apiConfigured || !configuredLanguages.includes(selectedLanguage)} value="whatsapp">Official WhatsApp API{!apiConfigured ? ' (not configured)' : configuredLanguages.includes(selectedLanguage) ? '' : ' (template not configured)'}</option>
            </select>
          </label>
          <label className="field" htmlFor="reminder-language"><span className="field__label">Message language</span>
            <select className="field__input" id="reminder-language" onChange={(event) => setSelectedLanguage(getMessageLanguage(event.target.value))} value={selectedLanguage}>
              <option value="en">English</option><option value="ne">नेपाली</option>
            </select>
          </label>
        </div>
        <label className="field" htmlFor="reminder-message"><span className="field__label">Reminder message</span>
          <textarea className="field__input financial-textarea" id="reminder-message" maxLength={4000} onChange={(event) => setMessage(event.target.value)} required rows={7} value={message} />
        </label>
        <label className="field" htmlFor="reminder-notes"><span className="field__label">Notes (optional)</span>
          <textarea className="field__input financial-textarea" id="reminder-notes" maxLength={2000} onChange={(event) => setNotes(event.target.value)} rows={2} value={notes} />
        </label>
        <p className="form-notice">WhatsApp messages are never sent without explicit confirmation. The message footer is required.</p>
        {error && <p className="people-form__alert" role="alert">{error}</p>}
        <div className="modal__actions"><Button disabled={saving} onClick={onClose} type="button" variant="secondary">Cancel</Button><Button disabled={saving || !transaction} type="submit">{saving ? 'Saving…' : reschedule ? 'Schedule new reminder' : reminder ? 'Save changes' : 'Schedule reminder'}</Button></div>
      </form>
    </Modal>
  )
}

function ReminderDetails({ reminder, onClose }: { reminder: ReminderView; onClose: () => void }) {
  return (
    <Modal description="Reminder details and latest delivery information." onClose={onClose} title="Reminder details">
      <div className="whatsapp-preview">
        <dl>
          <div><dt>Person</dt><dd>{reminder.person_name}</dd></div>
          <div><dt>Phone</dt><dd>{reminder.phone || 'No phone number'}</dd></div>
          <div><dt>Transaction</dt><dd>{reminder.description} · {reminder.transaction_type === 'lent' ? 'Money lent' : 'Money borrowed'}</dd></div>
          <div><dt>Outstanding</dt><dd>{formatCurrency(reminder.remaining_balance)}</dd></div>
          <div><dt>Scheduled</dt><dd>{formatDate(reminder.reminder_date)} at {reminder.reminder_time.slice(0, 5)} · {reminder.timezone}</dd></div>
          <div><dt>Status</dt><dd>{statusTitle(reminder.status)} · {reminder.delivery_status.replace('_', ' ')}</dd></div>
          {reminder.last_error && <div><dt>Last error</dt><dd>{reminder.last_error}</dd></div>}
          {reminder.notes && <div><dt>Notes</dt><dd>{reminder.notes}</dd></div>}
        </dl>
        <label className="field"><span className="field__label">Message</span><textarea className="field__input financial-textarea" readOnly rows={7} value={reminder.message} /></label>
        <div className="modal__actions"><Button onClick={onClose} type="button">Close</Button></div>
      </div>
    </Modal>
  )
}
