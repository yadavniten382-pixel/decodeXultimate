import { useEffect, useState } from 'react'
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Bell, Clock3, Plus, ReceiptText, Sparkles, UserRoundPlus, Users, Wallet } from 'lucide-react'
import { Link, useOutletContext } from 'react-router-dom'
import { demoTransactions } from '../data/demo'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { getErrorMessage } from '../lib/errorMessage'
import { formatCurrency } from '../lib/formatCurrency'
import { usePeopleDashboard } from '../hooks/usePeople'
import { useFinancialDashboard } from '../hooks/useFinancialManagement'
import type { LayoutContext } from '../types/layout.types'
import { PaymentHistory } from '../components/transactions/PaymentHistory'
import { useAuth } from '../hooks/useAuth'
import { getReminderAccountSettings, listMessageHistory, listReminders } from '../services/reminders.service'
import { loadPersonalFinanceData } from '../services/personal-finance.service'
import type { PersonalFinanceEntry } from '../types/database.types'
import type { MessageHistoryRecord, ReminderView } from '../types/reminders.types'

function AccountDashboard({ onAddTransaction }: { onAddTransaction: () => void }) {
  const people = usePeopleDashboard()
  const financial = useFinancialDashboard()

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div><div className="eyebrow">YOUR ACCOUNT</div><h1>Your dashboard</h1><p className="page-heading__description">A clear view of your lending, borrowing, and personal finances.</p></div>
      </div>
      <section aria-label="Quick actions" className="dashboard-quick-actions">
        <button className="dashboard-quick-action dashboard-quick-action--primary" onClick={onAddTransaction} type="button"><Plus size={17} /><span>Add transaction</span></button>
        <Link className="dashboard-quick-action" to="/money-lent"><ArrowUpRight size={17} /><span>Lend money</span></Link>
        <Link className="dashboard-quick-action" to="/money-borrowed"><ArrowDownLeft size={17} /><span>Borrow money</span></Link>
        <Link className="dashboard-quick-action" to="/transactions"><ReceiptText size={17} /><span>Record payment</span></Link>
        <Link className="dashboard-quick-action" to="/people"><UserRoundPlus size={17} /><span>Add person</span></Link>
        <Link className="dashboard-quick-action" to="/my-finances?tab=income&action=add"><Wallet size={17} /><span>Add income</span></Link>
        <Link className="dashboard-quick-action" to="/my-finances?tab=expenses&action=add"><ArrowDownLeft size={17} /><span>Add expense</span></Link>
      </section>
      <section aria-label="People summary" className="summary-grid people-dashboard-summary">
        <Card className="summary-card">
          <div className="summary-card__top"><span className="summary-card__icon"><Users size={18} /></span><span className="summary-card__tag">Your contacts</span></div>
          <p className="summary-card__label">Total people</p><p className="summary-card__amount">{people.loading ? '—' : people.data?.totalPeople ?? 0}</p>
          <p className="summary-card__foot">Permanent profiles in your account</p>
        </Card>
        <Card className="summary-card summary-card--owed">
          <div className="summary-card__top"><span className="summary-card__icon"><ArrowUpRight size={18} /></span><span className="summary-card__tag">Lent activity</span></div>
          <p className="summary-card__label">People with outstanding receivable</p><p className="summary-card__amount positive">{people.loading ? '—' : people.data?.peopleWithReceivable ?? 0}</p>
          <p className="summary-card__foot">Based on existing transactions and payments</p>
        </Card>
        <Card className="summary-card summary-card--owe">
          <div className="summary-card__top"><span className="summary-card__icon"><ArrowDownLeft size={18} /></span><span className="summary-card__tag">Borrowed activity</span></div>
          <p className="summary-card__label">People with outstanding payable</p><p className="summary-card__amount pending">{people.loading ? '—' : people.data?.peopleWithPayable ?? 0}</p>
          <p className="summary-card__foot">Receivables and payables remain separate</p>
        </Card>
      </section>
      {people.error && <div className="people-dashboard-error"><p role="alert">{people.error}</p><Button onClick={people.refresh} size="sm" variant="secondary">Try again</Button></div>}
      <section aria-label="Financial summary" className="financial-dashboard-grid financial-dashboard-grid--six">
        <FinancialSummaryLink to="/money-lent" label="Total money lent" value={financial.lent?.totalAmount} loading={financial.loading || Boolean(financial.error)} tone="positive" />
        <FinancialSummaryLink to="/money-borrowed" label="Total money borrowed" value={financial.borrowed?.totalAmount} loading={financial.loading || Boolean(financial.error)} tone="pending" />
        <FinancialSummaryLink to="/money-lent" label="Total received" value={financial.lent?.totalRepaid} loading={financial.loading || Boolean(financial.error)} tone="positive" />
        <FinancialSummaryLink to="/money-borrowed" label="Total paid" value={financial.borrowed?.totalRepaid} loading={financial.loading || Boolean(financial.error)} tone="pending" />
        <FinancialSummaryLink to="/money-lent" label="Total receivable" value={financial.lent?.totalOutstanding} loading={financial.loading || Boolean(financial.error)} tone="positive" />
        <FinancialSummaryLink to="/money-borrowed" label="Total payable" value={financial.borrowed?.totalOutstanding} loading={financial.loading || Boolean(financial.error)} tone="pending" />
      </section>
      {financial.error && <div className="people-dashboard-error"><p role="alert">{financial.error}</p><Button onClick={financial.refresh} size="sm" variant="secondary">Try again</Button></div>}
      <DashboardPersonalFinanceOverview />
      <DashboardReminderSummary />
      <Card className="financial-dashboard-recent">
        <header className="section-heading"><div><h2>Recent payments</h2><p>Latest real payments recorded in your account.</p></div><Link className="text-link" to="/transactions">View transactions <ArrowRight size={15} /></Link></header>
        <PaymentHistory maxRows={5} onChanged={financial.refresh} showFilters={false} />
      </Card>
      <Card className="people-dashboard-recent">
        <header className="section-heading"><div><h2>Recently added people</h2><p>The latest profiles in your account.</p></div><Link className="text-link" to="/people">View all <ArrowRight size={15} /></Link></header>
        {people.loading ? <p className="people-dashboard-empty">Loading people…</p> : people.data?.recentlyAdded.length ? (
          <div className="people-dashboard-recent__list">
            {people.data.recentlyAdded.map((person) => (
              <Link className="people-dashboard-recent__row" key={person.id} to={`/people/${person.id}`}>
                <span className="avatar">{person.full_name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'P'}</span>
                <span><strong>{person.full_name}</strong><small>{person.phone || 'No phone number'}</small></span><ArrowRight aria-hidden="true" size={16} />
              </Link>
            ))}
          </div>
        ) : <div className="people-dashboard-empty"><p>{people.error ? 'People summary is unavailable until your account data can be loaded.' : 'No people have been added yet.'}</p><Link className="text-link" to="/people">Go to People <ArrowRight size={15} /></Link></div>}
      </Card>
    </div>
  )
}

function getKathmanduDate() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function DashboardPersonalFinanceOverview() {
  const { user } = useAuth()
  const userId = user?.id ?? null
  const [result, setResult] = useState<{
    userId: string | null
    requestId: number
    entries: PersonalFinanceEntry[]
    today: string
    error: string
  }>({ userId: null, requestId: -1, entries: [], today: '', error: '' })
  const [reloadId, setReloadId] = useState(0)

  useEffect(() => {
    let active = true
    if (!userId) return () => { active = false }

    loadPersonalFinanceData(userId)
      .then((data) => {
        if (!active) return
        setResult({ userId, requestId: reloadId, entries: data.entries, today: getKathmanduDate(), error: '' })
      })
      .catch((loadError: unknown) => {
        if (active) setResult({
          userId,
          requestId: reloadId,
          entries: [],
          today: getKathmanduDate(),
          error: getErrorMessage(loadError, 'Could not load personal finance totals.'),
        })
      })

    return () => { active = false }
  }, [reloadId, userId])

  const isCurrentResult = Boolean(userId && result.userId === userId && result.requestId === reloadId)
  const loading = Boolean(userId && !isCurrentResult)
  const error = isCurrentResult ? result.error : ''
  const entries = isCurrentResult ? result.entries : []
  const monthEntries = entries.filter((entry) => entry.entry_date.slice(0, 7) === result.today.slice(0, 7))
  const income = monthEntries
    .filter((entry) => entry.entry_type === 'income')
    .reduce((total, entry) => total + Math.round(entry.amount * 100), 0) / 100
  const expenses = monthEntries
    .filter((entry) => entry.entry_type === 'expense')
    .reduce((total, entry) => total + Math.round(entry.amount * 100), 0) / 100
  const maxAmount = Math.max(income, expenses, 1)

  return (
    <Card className="dashboard-personal-overview">
      <header className="section-heading">
        <div><h2>Personal finances this month</h2><p>Income and expenses are kept separate from lending and borrowing.</p></div>
        <Link className="text-link" to="/my-finances">View My Finances <ArrowRight size={15} /></Link>
      </header>
      {error ? (
        <div className="dashboard-personal-overview__state dashboard-personal-overview__state--error">
          <p role="alert">{error}</p>
          <Button onClick={() => setReloadId((current) => current + 1)} size="sm" variant="secondary">Try again</Button>
        </div>
      ) : (
        <div aria-live="polite" className="dashboard-personal-overview__content">
          <div className="dashboard-personal-overview__metrics">
            <div><span>Income</span><strong className="positive">{loading ? '—' : formatCurrency(income)}</strong></div>
            <div><span>Expenses</span><strong className="pending">{loading ? '—' : formatCurrency(expenses)}</strong></div>
            <div><span>Net savings</span><strong className={income >= expenses ? 'positive' : 'pending'}>{loading ? '—' : formatCurrency(income - expenses)}</strong></div>
          </div>
          <div aria-label="Monthly income and expense comparison" className="dashboard-personal-overview__bars" role="img">
            <div><span>Income</span><span className="dashboard-personal-overview__track"><span className="dashboard-personal-overview__bar dashboard-personal-overview__bar--income" style={{ width: `${loading ? 0 : income / maxAmount * 100}%` }} /></span></div>
            <div><span>Expenses</span><span className="dashboard-personal-overview__track"><span className="dashboard-personal-overview__bar dashboard-personal-overview__bar--expense" style={{ width: `${loading ? 0 : expenses / maxAmount * 100}%` }} /></span></div>
          </div>
          {!loading && entries.length === 0 && <p className="dashboard-personal-overview__empty">No personal income or expenses recorded yet. Add your first entry in My Finances.</p>}
        </div>
      )}
    </Card>
  )
}

function DashboardReminderSummary() {
  const { user } = useAuth()
  const [reminders, setReminders] = useState<ReminderView[]>([])
  const [messages, setMessages] = useState<MessageHistoryRecord[]>([])
  const [timezone, setTimezone] = useState('Asia/Kathmandu')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let active = true
    if (!user) {
      setLoading(false)
      return () => { active = false }
    }
    setLoading(true)
    Promise.all([listReminders(user.id), listMessageHistory(user.id), getReminderAccountSettings(user.id)])
      .then(([nextReminders, nextMessages, settings]) => {
        if (!active) return
        setReminders(nextReminders)
        setMessages(nextMessages)
        setTimezone(settings.timezone)
        setError('')
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load reminder summary.')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [user?.id])

  const now = new Date()
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  const upcoming = reminders.filter((item) => item.status === 'pending' && item.remaining_balance > 0 && item.reminder_date > today)
  const dueToday = reminders.filter((item) => item.status === 'pending' && item.remaining_balance > 0 && item.reminder_date === today)
  const overdue = reminders.filter((item) => item.status === 'pending' && item.remaining_balance > 0 && item.reminder_date < today)
  const sent = messages.filter((item) => ['sent', 'delivered', 'read'].includes(item.delivery_status)).length
  const failed = messages.filter((item) => item.delivery_status === 'failed').length

  return (
    <Card className="dashboard-reminders">
      <header className="section-heading">
        <div><h2>Reminders & messages</h2><p>Counts and scheduled items from your account records.</p></div>
        <Link className="text-link" to="/reminders">View all reminders <ArrowRight size={15} /></Link>
      </header>
      {error && <p className="people-form__alert" role="alert">{error}</p>}
      <div className="dashboard-reminders__counts">
        <span><strong>{loading ? '—' : upcoming.length}</strong><small>Upcoming</small></span>
        <span><strong>{loading ? '—' : dueToday.length}</strong><small>Due today</small></span>
        <span><strong>{loading ? '—' : overdue.length}</strong><small>Overdue</small></span>
        <span><strong>{loading ? '—' : sent}</strong><small>Accepted / delivered</small></span>
        <span><strong>{loading ? '—' : failed}</strong><small>Failed</small></span>
      </div>
      {upcoming.slice(0, 3).map((reminder) => (
        <Link className="dashboard-reminders__item" key={reminder.id} to="/reminders">
          <span><Bell size={15} /><strong>{reminder.person_name}</strong><small>{reminder.description} · {formatCurrency(reminder.remaining_balance)}</small></span>
          <small>{reminder.reminder_date}</small>
        </Link>
      ))}
      <div className="dashboard-reminders__actions"><Link className="text-link" to="/reminders">Create or send a reminder <ArrowRight size={14} /></Link><Link className="text-link" to="/reminders?status=failed">Retry failed reminder <ArrowRight size={14} /></Link></div>
    </Card>
  )
}

function FinancialSummaryLink({ to, label, value, loading, tone }: {
  to: string
  label: string
  value?: number
  loading: boolean
  tone: 'positive' | 'pending'
}) {
  return (
    <Link className="financial-dashboard-card-link" to={to}>
      <Card className="financial-dashboard-card">
        <div className="financial-dashboard-card__heading"><span>{label}</span><ArrowRight size={15} /></div>
        <strong className={tone}>{loading || value === undefined ? '—' : formatCurrency(value)}</strong>
      </Card>
    </Link>
  )
}

export function DashboardPage() {
  const { demoMode, openAddTransaction } = useOutletContext<LayoutContext>()
  const [demoNoticeVisible, setDemoNoticeVisible] = useState(true)

  if (!demoMode) {
    return <AccountDashboard onAddTransaction={openAddTransaction} />
  }

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow"><Sparkles size={14} /> YOUR MONEY, AT A GLANCE</div>
          <h1>Good morning, Niten Yadav <span className="wave">✦</span></h1>
          <p className="page-heading__description">Here’s where things stand with the people in your life.</p>
        </div>
        <span className="demo-label"><span /> DEMO DATA</span>
      </div>

      {demoNoticeVisible && (
        <div className="demo-notice">
          <span className="demo-notice__icon"><Sparkles size={16} /></span>
          <p><strong>You’re exploring with sample data.</strong> Nothing here is connected or saved.</p>
          <button aria-label="Dismiss demo notice" className="demo-notice__dismiss" onClick={() => setDemoNoticeVisible(false)} type="button">Got it</button>
        </div>
      )}

      <section aria-label="Money summary" className="summary-grid">
        <Card className="summary-card summary-card--owed">
          <div className="summary-card__top">
            <span className="summary-card__icon"><ArrowUpRight size={18} /></span>
            <span className="summary-card__tag">4 people</span>
          </div>
          <p className="summary-card__label">You’re owed</p>
          <p className="summary-card__amount positive">{formatCurrency(4820)}</p>
          <p className="summary-card__foot">Across 6 open transactions</p>
        </Card>
        <Card className="summary-card summary-card--owe">
          <div className="summary-card__top">
            <span className="summary-card__icon"><ArrowDownLeft size={18} /></span>
            <span className="summary-card__tag">3 people</span>
          </div>
          <p className="summary-card__label">You owe</p>
          <p className="summary-card__amount pending">{formatCurrency(1250)}</p>
          <p className="summary-card__foot">Across 3 open transactions</p>
        </Card>
        <Card className="summary-card summary-card--net">
          <div className="summary-card__top">
            <span className="summary-card__icon summary-card__icon--net"><ArrowRight size={18} /></span>
            <span className="summary-card__tag">Net balance</span>
          </div>
          <p className="summary-card__label">You’re ahead overall</p>
          <p className="summary-card__amount positive">{formatCurrency(3570)}</p>
          <p className="summary-card__foot">You’re owed more than you owe</p>
        </Card>
      </section>

      <section className="dashboard-grid">
        <Card className="activity-card">
          <header className="section-heading">
            <div>
              <h2>Recent activity</h2>
              <p>A little movement, all in one place.</p>
            </div>
            <Link className="text-link" to="/transactions">See all <ArrowRight size={15} /></Link>
          </header>
          <div className="transaction-list">
            {demoTransactions.slice(0, 4).map((transaction) => {
              const isLent = transaction.direction === 'lent'
              const Icon = isLent ? ArrowUpRight : ArrowDownLeft
              return (
                <div className="transaction-row" key={transaction.id}>
                  <span className={`avatar avatar--${transaction.initials.toLowerCase()}`}>{transaction.initials}</span>
                  <div className="transaction-row__person">
                    <p>{transaction.person}</p>
                    <span>{transaction.detail} · {transaction.date}</span>
                  </div>
                  <div className="transaction-row__amount">
                    <p className={isLent ? 'positive' : 'pending'}>
                      {isLent ? '+' : '−'}{formatCurrency(transaction.amount)}
                    </p>
                    <span className={`status status--${transaction.status.toLowerCase().replace(' ', '-')}`}>
                      {transaction.status}
                    </span>
                  </div>
                  <Icon aria-label={isLent ? 'Lent' : 'Borrowed'} className="transaction-row__direction" size={16} />
                </div>
              )
            })}
          </div>
          <button className="add-inline" onClick={openAddTransaction} type="button">
            <Plus size={16} /> Add a transaction
          </button>
        </Card>

        <Card className="reminder-card">
          <header className="section-heading">
            <div>
              <h2>Coming up</h2>
              <p>Friendly heads-up, no pressure.</p>
            </div>
            <span className="reminder-count">2</span>
          </header>
          <div className="reminder-item">
            <span className="reminder-item__icon"><Clock3 size={17} /></span>
            <div className="reminder-item__copy">
              <p>Rent share from Niten Yadav</p>
              <span>Due in 2 days · {formatCurrency(850)}</span>
            </div>
          </div>
          <div className="reminder-item">
            <span className="reminder-item__icon reminder-item__icon--warm"><Clock3 size={17} /></span>
            <div className="reminder-item__copy">
              <p>Weekend trip from Niten Yadav</p>
              <span>Due in 5 days · {formatCurrency(240)}</span>
            </div>
          </div>
          <Link className="text-link reminder-all" to="/reminders">All reminders <ArrowRight size={15} /></Link>
        </Card>
      </section>

      <section className="quick-add">
        <div className="quick-add__copy">
          <span className="quick-add__spark"><Sparkles size={17} /></span>
          <div>
            <h2>Keep it simple. Keep it clear.</h2>
            <p>Note a loan or expense split so everyone’s on the same page.</p>
          </div>
        </div>
        <Button onClick={openAddTransaction} variant="secondary"><Plus size={17} /> Add transaction</Button>
      </section>
    </div>
  )
}
