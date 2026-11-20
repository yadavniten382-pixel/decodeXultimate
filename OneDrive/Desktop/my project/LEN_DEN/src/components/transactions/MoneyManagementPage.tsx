import { useMemo, useState } from 'react'
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarDays,
  Eye,
  MessageCircle,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { useFinancialManagement } from '../../hooks/useFinancialManagement'
import { formatCurrency } from '../../lib/formatCurrency'
import {
  deleteFinancialTransaction,
  recordFinancialPayment,
  saveFinancialTransaction,
} from '../../services/financial.service'
import type {
  FinancialPaymentInput,
  FinancialTransactionInput,
  ManagedTransaction,
  TransactionFilters,
  TransactionSort,
  TransactionStatusFilter,
} from '../../types/financial.types'
import type { TransactionType } from '../../types/database.types'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Field } from '../ui/Field'
import { Modal } from '../ui/Modal'
import { FinancialTransactionForm } from './FinancialTransactionForm'
import { PaymentHistory } from './PaymentHistory'
import { RecordPaymentForm } from './RecordPaymentForm'
import { WhatsAppPreviewModal } from '../reminders/WhatsAppPreviewModal'
import {
  getMessageLanguage,
  getReminderAccountSettings,
  getTransactionMessageDraft,
} from '../../services/reminders.service'
import type { MessageDraft } from '../../types/reminders.types'

type MoneyManagementPageProps = {
  direction: TransactionType | null
}

const INITIAL_FILTERS: TransactionFilters = {
  status: 'all',
  search: '',
  dateFrom: '',
  dateTo: '',
  personId: '',
  amountMin: '',
  amountMax: '',
  sort: 'date_desc',
}

function formatDate(value: string | null | undefined) {
  if (!value) return '—'
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
    .format(new Date(`${value.slice(0, 10)}T00:00:00`))
}

function statusLabel(status: ManagedTransaction['status']) {
  return {
    pending: 'Pending',
    partially_paid: 'Partially paid',
    completed: 'Completed',
    overdue: 'Overdue',
  }[status]
}

function SummaryCard({ label, value, foot, tone = '' }: { label: string; value: string | number; foot?: string; tone?: string }) {
  return (
    <Card className="financial-summary-card">
      <span className="financial-summary-card__label">{label}</span>
      <strong className={tone}>{value}</strong>
      {foot && <small>{foot}</small>}
    </Card>
  )
}

export function MoneyManagementPage({ direction }: MoneyManagementPageProps) {
  const { user } = useAuth()
  const [filters, setFilters] = useState(INITIAL_FILTERS)
  const [page, setPage] = useState(1)
  const [formTransaction, setFormTransaction] = useState<ManagedTransaction | null | undefined>(undefined)
  const [detailTransaction, setDetailTransaction] = useState<ManagedTransaction | null>(null)
  const [paymentTransaction, setPaymentTransaction] = useState<ManagedTransaction | null>(null)
  const [deleteTransaction, setDeleteTransaction] = useState<ManagedTransaction | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [notice, setNotice] = useState('')
  const [messageDraft, setMessageDraft] = useState<MessageDraft | null>(null)
  const [messageError, setMessageError] = useState('')
  const queryFilters = useMemo(() => ({ ...filters }), [filters])
  const result = useFinancialManagement(direction, queryFilters, page)
  const totalPages = Math.max(1, Math.ceil(result.totalCount / result.pageSize))
  const isLent = direction === 'lent'
  const heading = direction === null ? 'Transactions' : isLent ? 'Money lent' : 'Money borrowed'
  const description = direction === null
    ? 'All money lent and borrowed, together in one place.'
    : isLent
      ? 'Track money you have lent and what has been paid back.'
      : 'Track money you have borrowed and what you have repaid.'
  const filterError = filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo
    ? 'The start date must be on or before the end date.'
    : filters.amountMin && filters.amountMax && Number(filters.amountMin) > Number(filters.amountMax)
      ? 'The minimum amount cannot exceed the maximum.'
      : ''
  const hasActiveFilters = filters.status !== 'all'
    || Boolean(filters.search || filters.personId || filters.dateFrom || filters.dateTo || filters.amountMin || filters.amountMax)

  function updateFilter<Key extends keyof TransactionFilters>(key: Key, value: TransactionFilters[Key]) {
    setFilters((current) => ({ ...current, [key]: value }))
    setPage(1)
    setNotice('')
  }

  async function saveTransaction(input: FinancialTransactionInput) {
    const transactionType = formTransaction?.transaction_type ?? direction
    if (!user || !transactionType) throw new Error('Choose a transaction type before saving.')
    await saveFinancialTransaction(input, user.id, formTransaction?.id)
    setFormTransaction(undefined)
    setNotice(formTransaction ? 'Transaction details updated.' : 'Transaction added.')
    if (!formTransaction) setPage(1)
    result.refresh()
  }

  async function savePayment(transactionId: string, input: FinancialPaymentInput, idempotencyKey: string) {
    if (!user) throw new Error('Sign in before recording a payment.')
    await recordFinancialPayment(transactionId, input, idempotencyKey, user.id)
    setNotice(paymentTransaction?.transaction_type === 'lent' ? 'Payment received and recorded.' : 'Repayment recorded.')
    setPaymentTransaction(null)
    setDetailTransaction(null)
    result.refresh()
  }

  async function prepareWhatsAppMessage(transaction: ManagedTransaction) {
    if (!user) {
      setMessageError('Sign in before preparing a WhatsApp message.')
      return
    }
    setMessageError('')
    try {
      const settings = await getReminderAccountSettings(user.id)
      setMessageDraft(await getTransactionMessageDraft(user.id, transaction.id, getMessageLanguage(settings.language)))
    } catch (messageLoadError) {
      setMessageError(messageLoadError instanceof Error ? messageLoadError.message : 'Could not prepare the WhatsApp message.')
    }
  }

  async function confirmDelete() {
    if (!deleteTransaction || !user || deleting || deleteTransaction.amount_repaid > 0) return
    setDeleting(true)
    setDeleteError('')
    try {
      await deleteFinancialTransaction(deleteTransaction.id, user.id)
      setNotice('Transaction deleted.')
      setDeleteTransaction(null)
      setDetailTransaction(null)
      if (page > 1 && result.transactions.length === 1) setPage(page - 1)
      result.refresh()
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Could not delete this transaction.')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="page-stack">
      <div className="page-heading financial-heading">
        <div>
          <div className="eyebrow">{direction === null ? 'YOUR LEDGER' : isLent ? 'ON THE WAY BACK' : 'YOUR SIDE OF THE LEDGER'}</div>
          <h1>{heading}</h1>
          <p className="page-heading__description">{description}</p>
        </div>
        {direction && (
          <Button onClick={() => setFormTransaction(null)}><Plus size={17} /> Add money {isLent ? 'lent' : 'borrowed'}</Button>
        )}
      </div>

      {notice && <p className="people-notice" role="status">{notice}</p>}
      {messageError && <p className="people-form__alert" role="alert">{messageError}</p>}
      {direction && result.summary && (
        <section aria-label={`${heading} summary`} className="financial-summary-grid">
          <SummaryCard label={isLent ? 'Total money lent' : 'Total money borrowed'} value={formatCurrency(result.summary.totalAmount)} />
          <SummaryCard label={isLent ? 'Total amount received' : 'Total amount repaid'} value={formatCurrency(result.summary.totalRepaid)} tone="positive" />
          <SummaryCard label={isLent ? 'Outstanding receivable' : 'Outstanding payable'} value={formatCurrency(result.summary.totalOutstanding)} tone={result.summary.totalOutstanding > 0 ? (isLent ? 'positive' : 'pending') : ''} />
          <SummaryCard label="Transactions" value={result.summary.transactionCount} />
          <SummaryCard label="Overdue transactions" value={result.summary.overdueCount} tone={result.summary.overdueCount ? 'pending' : ''} />
        </section>
      )}

      <Card className="financial-toolbar">
        <label className="financial-search" htmlFor="financial-search">
          <Search aria-hidden="true" size={17} />
          <input
            autoComplete="off"
            id="financial-search"
            onChange={(event) => updateFilter('search', event.target.value)}
            placeholder="Search person, phone or description"
            type="search"
            value={filters.search}
          />
          {filters.search && <button aria-label="Clear search" className="icon-button" onClick={() => updateFilter('search', '')} type="button"><X size={16} /></button>}
        </label>
        <label className="financial-filter">
          <span>Status</span>
          <select onChange={(event) => updateFilter('status', event.target.value as TransactionStatusFilter)} value={filters.status}>
            <option value="all">All transactions</option>
            <option value="pending">Pending</option>
            <option value="partially_paid">Partially paid</option>
            <option value="completed">Completed</option>
            <option value="overdue">Overdue</option>
          </select>
        </label>
        <label className="financial-filter">
          <span>Person</span>
          <select onChange={(event) => updateFilter('personId', event.target.value)} value={filters.personId}>
            <option value="">All people</option>
            {result.people.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}
          </select>
        </label>
        <label className="financial-filter">
          <span>Sort by</span>
          <select onChange={(event) => updateFilter('sort', event.target.value as TransactionSort)} value={filters.sort}>
            <option value="date_desc">Newest first</option>
            <option value="date_asc">Oldest first</option>
            <option value="amount_desc">Amount: high to low</option>
            <option value="amount_asc">Amount: low to high</option>
            <option value="due_asc">Due date</option>
            <option value="name_asc">Person name</option>
          </select>
        </label>
        <div className="financial-range">
          <Field label="From date" name="financial-date-from" onChange={(event) => updateFilter('dateFrom', event.target.value)} type="date" value={filters.dateFrom} />
          <Field label="To date" name="financial-date-to" onChange={(event) => updateFilter('dateTo', event.target.value)} type="date" value={filters.dateTo} />
        </div>
        <div className="financial-range">
          <Field label="Minimum amount" min="0" name="financial-amount-min" onChange={(event) => updateFilter('amountMin', event.target.value)} placeholder="Any" type="number" value={filters.amountMin} />
          <Field label="Maximum amount" min="0" name="financial-amount-max" onChange={(event) => updateFilter('amountMax', event.target.value)} placeholder="Any" type="number" value={filters.amountMax} />
        </div>
        {filterError && <p className="financial-filter-error" role="alert">{filterError}</p>}
        {(filters.status !== 'all' || filters.personId || filters.dateFrom || filters.dateTo || filters.amountMin || filters.amountMax || filters.search) && (
          <Button onClick={() => { setFilters(INITIAL_FILTERS); setPage(1) }} size="sm" variant="ghost">Clear filters</Button>
        )}
      </Card>

      {filterError ? (
        <Card className="people-state people-state--error"><p role="alert">{filterError}</p></Card>
      ) : result.error ? (
        <Card className="people-state people-state--error">
          <h2>Transactions couldn’t be loaded</h2>
          <p role="alert">{result.error}</p>
          <Button onClick={result.refresh} variant="secondary">Try again</Button>
        </Card>
      ) : result.loading ? (
        <Card aria-live="polite" className="people-state"><span className="spinner" /><p>Loading your transactions…</p></Card>
      ) : result.totalCount === 0 ? (
        <Card className="people-state">
          <span className="people-state__icon"><CalendarDays size={20} /></span>
          <h2>{hasActiveFilters ? 'No transactions match these filters' : `No ${direction === null ? '' : isLent ? 'lending' : 'borrowing '}transactions yet`}</h2>
          <p>{hasActiveFilters ? 'Try adjusting your search or filters.' : direction ? 'Add a transaction to start keeping an accurate record.' : 'Your lent and borrowed transactions will appear here.'}</p>
          {hasActiveFilters
            ? <Button onClick={() => { setFilters(INITIAL_FILTERS); setPage(1) }} variant="secondary">Clear filters</Button>
            : direction && <Button onClick={() => setFormTransaction(null)}><Plus size={16} /> Add transaction</Button>}
        </Card>
      ) : (
        <Card className="financial-table-card">
          <div className="financial-table-scroll">
            <table className="financial-table">
              <thead>
                <tr>
                  <th>Person</th><th>Description</th><th>Original amount</th><th>{direction === null ? 'Amount received / repaid' : isLent ? 'Amount received' : 'Amount repaid'}</th>
                  <th>Remaining balance</th><th>Transaction date</th><th>Due date</th><th>Status</th><th><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {result.transactions.map((transaction) => (
                  <TransactionRow
                    isLent={transaction.transaction_type === 'lent'}
                    key={transaction.id}
                    onDelete={() => { setDeleteTransaction(transaction); setDeleteError('') }}
                    onDetails={() => setDetailTransaction(transaction)}
                    onEdit={() => setFormTransaction(transaction)}
                    onPayment={() => setPaymentTransaction(transaction)}
                    transaction={transaction}
                  />
                ))}
              </tbody>
            </table>
          </div>
          <div className="financial-mobile-list">
            {result.transactions.map((transaction) => {
              const transactionIsLent = transaction.transaction_type === 'lent'
              return (
                <article className="financial-mobile-card" key={transaction.id}>
                  <header>
                    <span><strong>{transaction.person_name}</strong><small>{transaction.phone || 'No phone number'}</small></span>
                    <span className={`status status--${transaction.status.replace('_', '-')}`}>{statusLabel(transaction.status)}</span>
                  </header>
                  <p>{transaction.description}</p>
                  <dl>
                    <div><dt>Original</dt><dd>{formatCurrency(transaction.amount)}</dd></div>
                    <div><dt>{transactionIsLent ? 'Received' : 'Repaid'}</dt><dd>{formatCurrency(transaction.amount_repaid)}</dd></div>
                    <div><dt>Remaining</dt><dd>{formatCurrency(transaction.remaining_balance)}</dd></div>
                    <div><dt>Date</dt><dd>{formatDate(transaction.transaction_date)}</dd></div>
                    <div><dt>Due</dt><dd>{formatDate(transaction.due_date)}</dd></div>
                  </dl>
                  <div className="financial-mobile-card__actions">
                    <Button onClick={() => setDetailTransaction(transaction)} size="sm" variant="secondary"><Eye size={14} /> Details</Button>
                    <Button onClick={() => setFormTransaction(transaction)} size="sm" variant="secondary"><Pencil size={14} /> Edit</Button>
                    {transaction.remaining_balance > 0 && <Button onClick={() => setPaymentTransaction(transaction)} size="sm" variant="secondary">{transactionIsLent ? 'Record received' : 'Record repayment'}</Button>}
                    <Button aria-label="Delete transaction" className="financial-delete-button" onClick={() => { setDeleteTransaction(transaction); setDeleteError('') }} size="sm" variant="ghost"><Trash2 size={14} /></Button>
                  </div>
                </article>
              )
            })}
          </div>
          <footer className="people-pagination financial-pagination">
            <span>{result.totalCount} {result.totalCount === 1 ? 'transaction' : 'transactions'}</span>
            <div>
              <Button disabled={page <= 1} onClick={() => setPage((current) => current - 1)} size="sm" variant="secondary">Previous</Button>
              <span>Page {page} of {totalPages}</span>
              <Button disabled={page >= totalPages} onClick={() => setPage((current) => current + 1)} size="sm" variant="secondary">Next</Button>
            </div>
          </footer>
        </Card>
      )}

      {formTransaction !== undefined && (direction ?? formTransaction?.transaction_type) && (
        <FinancialTransactionForm
          direction={direction ?? formTransaction?.transaction_type ?? 'lent'}
          onClose={() => setFormTransaction(undefined)}
          onSave={saveTransaction}
          people={result.people}
          transaction={formTransaction ?? undefined}
        />
      )}
      {detailTransaction && (
        <TransactionDetails
          isLent={detailTransaction.transaction_type === 'lent'}
          onAddPayment={() => {
            setPaymentTransaction(detailTransaction)
            setDetailTransaction(null)
          }}
          onWhatsApp={() => void prepareWhatsAppMessage(detailTransaction)}
          onClose={() => setDetailTransaction(null)}
          onChanged={() => {
            setDetailTransaction(null)
            result.refresh()
          }}
          transaction={detailTransaction}
        />
      )}
      {paymentTransaction && (
        <RecordPaymentForm
          initialTransaction={paymentTransaction}
          onClose={() => setPaymentTransaction(null)}
          onSave={savePayment}
        />
      )}
      {deleteTransaction && (
        <Modal description="Transactions with payment history are protected from deletion." onClose={() => deleting ? undefined : setDeleteTransaction(null)} title="Delete transaction?">
          <div className="financial-delete">
            <p>Delete <strong>{deleteTransaction.description}</strong> for <strong>{deleteTransaction.person_name}</strong>?</p>
            {deleteTransaction.amount_repaid > 0
              ? <p className="financial-filter-error" role="alert">This transaction has payment history ({formatCurrency(deleteTransaction.amount_repaid)}) and cannot be deleted.</p>
              : <p>This action can’t be undone.</p>}
            {deleteError && <p className="people-form__alert" role="alert">{deleteError}</p>}
            <div className="modal__actions">
              <Button disabled={deleting} onClick={() => setDeleteTransaction(null)} type="button" variant="secondary">Cancel</Button>
              {deleteTransaction.amount_repaid === 0 && <Button className="button--danger" disabled={deleting} onClick={confirmDelete} type="button">{deleting ? 'Checking…' : 'Delete transaction'}</Button>}
            </div>
          </div>
        </Modal>
      )}
      {messageDraft && <WhatsAppPreviewModal draft={messageDraft} onClose={() => setMessageDraft(null)} onSent={() => setMessageDraft(null)} />}
    </div>
  )
}

function TransactionRow({
  transaction,
  isLent,
  onDetails,
  onEdit,
  onPayment,
  onDelete,
}: {
  transaction: ManagedTransaction
  isLent: boolean
  onDetails: () => void
  onEdit: () => void
  onPayment: () => void
  onDelete: () => void
}) {
  const Icon = isLent ? ArrowUpRight : ArrowDownLeft
  return (
    <tr>
      <td><Link className="financial-person-link" to={`/people/${transaction.person_id}`}><Icon size={15} />{transaction.person_name}<small>{transaction.phone || 'No phone number'}</small></Link></td>
      <td><span className="financial-description">{transaction.description}</span>{transaction.notes && <small className="financial-notes-preview">{transaction.notes}</small>}</td>
      <td>{formatCurrency(transaction.amount)}</td>
      <td>{formatCurrency(transaction.amount_repaid)}</td>
      <td className={transaction.remaining_balance > 0 ? (isLent ? 'positive' : 'pending') : ''}>{formatCurrency(transaction.remaining_balance)}</td>
      <td>{formatDate(transaction.transaction_date)}</td>
      <td>{formatDate(transaction.due_date)}</td>
      <td><span className={`status status--${transaction.status.replace('_', '-')}`}>{statusLabel(transaction.status)}</span></td>
      <td>
        <div className="financial-actions">
          <button aria-label={`View ${transaction.description}`} className="icon-button" onClick={onDetails} title="View details" type="button"><Eye size={15} /></button>
          <button aria-label={`Edit ${transaction.description}`} className="icon-button" onClick={onEdit} title="Edit transaction" type="button"><Pencil size={15} /></button>
          {transaction.remaining_balance > 0 && <button aria-label={isLent ? 'Record payment received' : 'Record repayment'} className="icon-button" onClick={onPayment} title={isLent ? 'Record payment received' : 'Record repayment'} type="button"><Plus size={16} /></button>}
          <button aria-label={`Delete ${transaction.description}`} className="icon-button financial-delete-button" onClick={onDelete} title="Delete transaction" type="button"><Trash2 size={15} /></button>
        </div>
      </td>
    </tr>
  )
}

function TransactionDetails({
  transaction,
  isLent,
  onClose,
  onAddPayment,
  onWhatsApp,
  onChanged,
}: {
  transaction: ManagedTransaction
  isLent: boolean
  onClose: () => void
  onAddPayment: () => void
  onWhatsApp: () => void
  onChanged: () => void
}) {
  return (
    <Modal description={`Transaction with ${transaction.person_name}`} onClose={onClose} title="Transaction details">
      <div className="financial-details">
        <dl>
          <div><dt>Person</dt><dd><Link className="text-link" to={`/people/${transaction.person_id}`}>{transaction.person_name}</Link>{transaction.phone && <span>{transaction.phone}</span>}</dd></div>
          <div><dt>Description</dt><dd>{transaction.description}</dd></div>
          <div><dt>Original amount</dt><dd>{formatCurrency(transaction.amount)}</dd></div>
          <div><dt>{isLent ? 'Amount received' : 'Amount repaid'}</dt><dd>{formatCurrency(transaction.amount_repaid)}</dd></div>
          <div><dt>Remaining balance</dt><dd>{formatCurrency(transaction.remaining_balance)}</dd></div>
          <div><dt>Transaction date</dt><dd>{formatDate(transaction.transaction_date)}</dd></div>
          <div><dt>Due date</dt><dd>{formatDate(transaction.due_date)}</dd></div>
          <div><dt>Status</dt><dd><span className={`status status--${transaction.status.replace('_', '-')}`}>{statusLabel(transaction.status)}</span></dd></div>
          {transaction.notes && <div><dt>Notes</dt><dd>{transaction.notes}</dd></div>}
        </dl>
        <div className="financial-payment-history">
          <div className="financial-payment-history__heading"><strong>Payment history</strong><span>{transaction.phone && <Button onClick={onWhatsApp} size="sm" variant="secondary"><MessageCircle size={14} /> Send WhatsApp</Button>}{transaction.remaining_balance > 0 && <Button onClick={onAddPayment} size="sm"><Plus size={14} /> {isLent ? 'Record received' : 'Record repayment'}</Button>}</span></div>
          <PaymentHistory onChanged={onChanged} showFilters transactionId={transaction.id} />
        </div>
      </div>
    </Modal>
  )
}
