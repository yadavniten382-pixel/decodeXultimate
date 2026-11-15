import { useCallback, useEffect, useRef, useState } from 'react'
import { Bell, Check, ExternalLink, LoaderCircle } from 'lucide-react'
import { formatCurrency } from '../../lib/formatCurrency'
import { createMessageText } from '../../lib/whatsapp'
import { useAuth } from '../../hooks/useAuth'
import { getReminderAccountSettings, listAllManagedTransactions } from '../../services/reminders.service'
import type { ManagedTransaction } from '../../types/financial.types'
import type { MessageDraft, MessageLanguage } from '../../types/reminders.types'
import { Button } from '../ui/Button'
import { WhatsAppPreviewModal } from '../reminders/WhatsAppPreviewModal'

const REFRESH_INTERVAL_MS = 5 * 60 * 1000
const MESSAGE_FOOTER = 'By LEN_DEN Money Manager'

type BrowserPermission = NotificationPermission | 'unsupported'

function getBrowserPermission(): BrowserPermission {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
}

function dateInTimezone(timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.year}-${values.month}-${values.day}`
}

function addCalendarDays(value: string, days: number) {
  const date = new Date(`${value}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function formatDueDate(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`))
}

function notificationStorageKey(userId: string, transaction: ManagedTransaction) {
  return `len-den-due-date-notified:${userId}:${transaction.id}:${transaction.due_date}`
}

async function showSystemNotification(transaction: ManagedTransaction) {
  const title = 'LEN_DEN payment reminder'
  const options: NotificationOptions = {
    body: 'A payment is due tomorrow. Open LEN_DEN to review and prepare a WhatsApp reminder.',
    icon: '/pwa-192.png',
    badge: '/lenden-mark.png',
    tag: `len-den-due:${transaction.id}:${transaction.due_date}`,
    data: { url: '/dashboard' },
  }
  const registration = 'serviceWorker' in navigator
    ? await navigator.serviceWorker.getRegistration()
    : undefined
  if (registration) {
    await registration.showNotification(title, options)
    return
  }
  new Notification(title, options)
}

function createDueDateMessage(transaction: ManagedTransaction, language: MessageLanguage): MessageDraft {
  const facts = {
    personName: transaction.person_name,
    transactionType: transaction.transaction_type,
    description: transaction.description,
    transactionAmount: Number(transaction.amount),
    transactionDate: transaction.transaction_date,
    dueDate: transaction.due_date,
    balance: Number(transaction.remaining_balance),
  }
  const messageType = transaction.transaction_type === 'lent' ? 'upcoming_reminder' : 'money_borrowed'
  const message = transaction.transaction_type === 'lent'
    ? createMessageText('upcoming_reminder', facts, language)
    : language === 'ne'
      ? `नमस्ते ${transaction.person_name},\n${transaction.description} को बाँकी ${formatCurrency(transaction.remaining_balance)} रकम ${formatDueDate(transaction.due_date ?? '')} मा तिर्ने योजना छ।\n\n${MESSAGE_FOOTER}`
      : `Hello ${transaction.person_name},\nI plan to repay ${formatCurrency(transaction.remaining_balance)} for ${transaction.description} by ${formatDueDate(transaction.due_date ?? '')}.\n\n${MESSAGE_FOOTER}`

  return {
    message_type: messageType,
    person_id: transaction.person_id,
    transaction_id: transaction.id,
    language,
    message,
    recipient_name: transaction.person_name,
    recipient_phone: transaction.phone,
  }
}

export function DueDateNotificationCenter() {
  const { user } = useAuth()
  const [upcoming, setUpcoming] = useState<ManagedTransaction[]>([])
  const [permission, setPermission] = useState<BrowserPermission>(getBrowserPermission)
  const [draft, setDraft] = useState<MessageDraft | null>(null)
  const [preparingId, setPreparingId] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const requestId = useRef(0)
  const active = useRef(true)

  const refresh = useCallback(async (grantedPermission = permission) => {
    if (!user) return
    const currentRequestId = ++requestId.current
    setLoading(true)
    try {
      const [transactions, settings] = await Promise.all([
        listAllManagedTransactions(user.id),
        getReminderAccountSettings(user.id),
      ])
      const dueTomorrow = addCalendarDays(dateInTimezone(settings.timezone), 1)
      const nextUpcoming = transactions.filter((transaction) => (
        transaction.due_date?.slice(0, 10) === dueTomorrow
        && transaction.remaining_balance > 0
      ))
      if (!active.current || currentRequestId !== requestId.current) return
      setUpcoming(nextUpcoming)
      setError('')

      if (grantedPermission === 'granted') {
        for (const transaction of nextUpcoming) {
          const storageKey = notificationStorageKey(user.id, transaction)
          if (localStorage.getItem(storageKey) === 'true') continue
          await showSystemNotification(transaction)
          localStorage.setItem(storageKey, 'true')
        }
      }
    } catch (loadError) {
      if (active.current && currentRequestId === requestId.current) {
        setError(loadError instanceof Error ? loadError.message : 'Could not check upcoming due dates.')
      }
    } finally {
      if (active.current && currentRequestId === requestId.current) setLoading(false)
    }
  }, [permission, user])

  useEffect(() => {
    active.current = true
    void refresh()
    const interval = window.setInterval(() => void refresh(), REFRESH_INTERVAL_MS)
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    window.addEventListener('focus', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      active.current = false
      requestId.current += 1
      window.clearInterval(interval)
      window.removeEventListener('focus', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [refresh])

  useEffect(() => {
    if (!open) return
    const mobile = window.matchMedia('(max-width: 760px)').matches
    const previousOverflow = document.body.style.overflow
    const trigger = triggerRef.current
    if (mobile) document.body.style.overflow = 'hidden'
    closeButtonRef.current?.focus()

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
        return
      }
      if (event.key !== 'Tab') return
      const focusable = Array.from(
        panelRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
        ) ?? [],
      )
      if (!focusable.length) {
        event.preventDefault()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      if (mobile) document.body.style.overflow = previousOverflow
      trigger?.focus()
    }
  }, [open])

  async function enableBrowserNotifications() {
    setError('')
    try {
      if (typeof Notification === 'undefined') {
        setPermission('unsupported')
        return
      }
      const nextPermission = await Notification.requestPermission()
      setPermission(nextPermission)
      if (nextPermission === 'granted') {
        await refresh(nextPermission)
      } else if (nextPermission === 'denied') {
        setError('Browser notifications are blocked. Allow them for LEN_DEN in your browser settings.')
      }
    } catch (permissionError) {
      setError(permissionError instanceof Error ? permissionError.message : 'Could not enable browser notifications.')
    }
  }

  async function prepareWhatsApp(transaction: ManagedTransaction) {
    if (!user || preparingId) return
    setPreparingId(transaction.id)
    setError('')
    try {
      const settings = await getReminderAccountSettings(user.id)
      setDraft(createDueDateMessage(transaction, settings.language))
    } catch (draftError) {
      setError(draftError instanceof Error ? draftError.message : 'Could not prepare the WhatsApp reminder.')
    } finally {
      setPreparingId('')
    }
  }

  return (
    <>
      <div className="due-notifications">
        <button
          aria-expanded={open}
          aria-label={`Due date notifications${upcoming.length ? `, ${upcoming.length} due tomorrow` : ''}`}
          className="due-notifications__trigger"
          onClick={() => setOpen((value) => !value)}
          ref={triggerRef}
          type="button"
        >
          <Bell aria-hidden="true" size={18} />
          {upcoming.length > 0 && <span className="due-notifications__count">{upcoming.length}</span>}
        </button>
        {open && (
          <section
            aria-labelledby="due-notifications-heading"
            aria-modal="true"
            className="due-notifications__panel"
            ref={panelRef}
            role="dialog"
          >
            <header>
              <div><strong id="due-notifications-heading">Due tomorrow</strong><span>Outstanding payments needing attention</span></div>
              <button aria-label="Close due date notifications" onClick={() => setOpen(false)} ref={closeButtonRef} type="button">×</button>
            </header>
            {permission === 'default' && (
              <Button className="due-notifications__enable" onClick={() => void enableBrowserNotifications()} size="sm" variant="secondary">
                <Bell size={14} /> Enable browser alerts
              </Button>
            )}
            {permission === 'granted' && (
              <p className="due-notifications__permission"><Check size={13} /> Browser alerts enabled</p>
            )}
            {permission === 'denied' && (
              <p className="due-notifications__permission">Browser alerts are blocked. You can still review due dates here.</p>
            )}
            {permission === 'unsupported' && (
              <p className="due-notifications__permission">This browser does not support system notifications.</p>
            )}
            {error && <p className="due-notifications__error" role="alert">{error}</p>}
            {loading && upcoming.length === 0 ? (
              <p className="due-notifications__empty"><LoaderCircle className="spinner-icon" size={16} /> Checking due dates…</p>
            ) : upcoming.length ? (
              <ul>
                {upcoming.map((transaction) => (
                  <li key={transaction.id}>
                    <div className="due-notifications__details">
                      <strong>{transaction.person_name}</strong>
                      <span>{transaction.transaction_type === 'lent' ? 'They owe you' : 'You owe'} {formatCurrency(transaction.remaining_balance)}</span>
                      <span>{transaction.description} · {formatDueDate(transaction.due_date ?? '')}</span>
                    </div>
                    <Button
                      disabled={!transaction.phone || Boolean(preparingId)}
                      onClick={() => void prepareWhatsApp(transaction)}
                      size="sm"
                      variant="secondary"
                    >
                      {preparingId === transaction.id ? <LoaderCircle className="spinner-icon" size={14} /> : <ExternalLink size={14} />}
                      {transaction.phone ? 'Prepare WhatsApp' : 'Add phone number'}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="due-notifications__empty">
                {error ? 'Upcoming due dates could not be loaded.' : 'No outstanding payments are due tomorrow.'}
              </p>
            )}
            <p className="due-notifications__note">
              Alerts run while LEN_DEN is open. WhatsApp only opens after you review the message and confirm permission to contact the recipient.
            </p>
          </section>
        )}
      </div>
      {draft && <WhatsAppPreviewModal draft={draft} onClose={() => setDraft(null)} />}
    </>
  )
}
