import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Download, Eye, MessageCircle, Pencil, Printer, Search, Trash2, X } from 'lucide-react'
import { formatCurrency } from '../../lib/formatCurrency'
import { createPaymentReceiptPdf } from '../../lib/paymentReceiptPdf'
import { useAuth } from '../../hooks/useAuth'
import { createPaymentMessage, getReminderAccountSettings } from '../../services/reminders.service'
import type { MessageDraft } from '../../types/reminders.types'
import { WhatsAppPreviewModal } from '../reminders/WhatsAppPreviewModal'
import {
  deleteFinancialPayment,
  getFinancialPaymentReceipt,
  listPaymentHistory,
  updateFinancialPayment,
} from '../../services/financial.service'
import type { FinancialPaymentInput, PaymentHistoryFilters, PaymentHistoryRecord } from '../../types/financial.types'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { Modal } from '../ui/Modal'

const INITIAL_FILTERS: PaymentHistoryFilters = {
  search: '',
  dateFrom: '',
  dateTo: '',
  paymentMethod: '',
  sort: 'date_desc',
}

const PAYMENT_METHODS = ['Cash', 'Bank Transfer', 'eSewa', 'Khalti', 'Other']

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
    .format(new Date(`${value.slice(0, 10)}T00:00:00`))
}

type PaymentHistoryProps = {
  personId?: string
  transactionId?: string
  maxRows?: number
  showFilters?: boolean
  onChanged?: () => void
}

export function PaymentHistory({
  personId,
  transactionId,
  maxRows,
  showFilters = true,
  onChanged,
}: PaymentHistoryProps) {
  const [filters, setFilters] = useState(INITIAL_FILTERS)
  const [payments, setPayments] = useState<PaymentHistoryRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<PaymentHistoryRecord | null>(null)
  const [deleting, setDeleting] = useState<PaymentHistoryRecord | null>(null)
  const [busy, setBusy] = useState(false)
  const [receiptError, setReceiptError] = useState('')
  const [messageError, setMessageError] = useState('')
  const [messageDraft, setMessageDraft] = useState<MessageDraft | null>(null)
  const { user } = useAuth()
  const queryFilters = useMemo(() => ({ ...filters }), [filters])

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    if (!user) {
      setError('Sign in to view payment history.')
      setLoading(false)
      return () => { active = false }
    }
    listPaymentHistory(queryFilters, { userId: user.id, personId, transactionId, maxRows })
      .then((rows) => { if (active) setPayments(rows) })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load payment history.')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [personId, transactionId, maxRows, queryFilters, user?.id])

  async function savePayment(paymentId: string, input: FinancialPaymentInput) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (!user) throw new Error('Sign in before editing a payment.')
      await updateFinancialPayment(paymentId, input, user.id)
      setEditing(null)
      setNotice('Payment updated. Balances have been recalculated.')
      onChanged?.()
      await reload()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not update this payment.')
    } finally {
      setBusy(false)
    }
  }

  async function confirmDelete() {
    if (!deleting || busy) return
    setBusy(true)
    setError('')
    try {
      if (!user) throw new Error('Sign in before deleting a payment.')
      await deleteFinancialPayment(deleting.id, user.id)
      setDeleting(null)
      setNotice('Payment deleted and recorded in the audit history. Balances have been recalculated.')
      onChanged?.()
      await reload()
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Could not delete this payment.')
    } finally {
      setBusy(false)
    }
  }

  async function reload() {
    setLoading(true)
    setError('')
    try {
      if (!user) throw new Error('Sign in to view payment history.')
      const rows = await listPaymentHistory(queryFilters, { userId: user.id, personId, transactionId, maxRows })
      setPayments(rows)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load payment history.')
    } finally {
      setLoading(false)
    }
  }

  async function handleReceipt(paymentId: string, action: 'preview' | 'download' | 'print') {
    setReceiptError('')
    let printMonitor: number | null = null
    let printFinished = false
    const finishPrint = () => {
      if (printFinished) return
      printFinished = true
      if (printMonitor !== null) window.clearInterval(printMonitor)
      window.dispatchEvent(new Event('len-den-print-end'))
    }
    if (action === 'print') window.dispatchEvent(new Event('len-den-print-start'))
    const printWindow = action === 'print' ? window.open('about:blank', '_blank') : null
    if (action === 'print' && !printWindow) {
      finishPrint()
      setReceiptError('Allow pop-ups to print the receipt.')
      return
    }

    try {
      if (printWindow) {
        printMonitor = window.setInterval(() => {
          if (printWindow.closed) finishPrint()
        }, 500)
        printWindow.addEventListener('afterprint', finishPrint, { once: true })
      }
      if (!user) throw new Error('Sign in to view this receipt.')
      const receipt = await getFinancialPaymentReceipt(paymentId, user.id)
      const pdf = createPaymentReceiptPdf(receipt)
      if (action === 'download') {
        pdf.save(`${receipt.receipt_number}.pdf`)
      } else {
        const url = URL.createObjectURL(pdf.output('blob'))
        if (action === 'preview') {
          setPreview({ url, receiptNumber: receipt.receipt_number })
        } else if (printWindow) {
          printWindow.addEventListener('load', () => {
            printWindow.print()
            window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
          }, { once: true })
          printWindow.location.href = url
        }
      }
    } catch (receiptLoadError) {
      if (action === 'print') finishPrint()
      printWindow?.close()
      setReceiptError(receiptLoadError instanceof Error ? receiptLoadError.message : 'Could not generate the payment receipt.')
    }
  }

  const [preview, setPreview] = useState<{ url: string; receiptNumber: string } | null>(null)
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview.url)
  }, [preview])

  function updateFilter<Key extends keyof PaymentHistoryFilters>(key: Key, value: PaymentHistoryFilters[Key]) {
    setFilters((current) => ({ ...current, [key]: value }))
    setNotice('')
  }

  async function prepareWhatsAppMessage(paymentId: string) {
    if (!user) {
      setMessageError('Sign in before preparing a WhatsApp message.')
      return
    }
    setMessageError('')
    try {
      const settings = await getReminderAccountSettings(user.id)
      setMessageDraft(await createPaymentMessage(user.id, paymentId, settings.language))
    } catch (messageLoadError) {
      setMessageError(messageLoadError instanceof Error ? messageLoadError.message : 'Could not prepare the payment message.')
    }
  }

  return (
    <section className="payment-history">
      {showFilters && (
        <div className="payment-history__filters">
          <label className="financial-search" htmlFor={`payment-search-${transactionId ?? personId ?? 'all'}`}>
            <Search aria-hidden="true" size={16} />
            <input
              id={`payment-search-${transactionId ?? personId ?? 'all'}`}
              onChange={(event) => updateFilter('search', event.target.value)}
              placeholder="Search payments"
              type="search"
              value={filters.search}
            />
            {filters.search && <button aria-label="Clear payment search" className="icon-button" onClick={() => updateFilter('search', '')} type="button"><X size={15} /></button>}
          </label>
          <label className="financial-filter"><span>Method</span><select onChange={(event) => updateFilter('paymentMethod', event.target.value)} value={filters.paymentMethod}><option value="">All methods</option>{PAYMENT_METHODS.map((method) => <option key={method} value={method}>{method}</option>)}</select></label>
          <Field label="From date" name="payment-history-from" onChange={(event) => updateFilter('dateFrom', event.target.value)} type="date" value={filters.dateFrom} />
          <Field label="To date" name="payment-history-to" onChange={(event) => updateFilter('dateTo', event.target.value)} type="date" value={filters.dateTo} />
          <label className="financial-filter"><span>Sort by</span><select onChange={(event) => updateFilter('sort', event.target.value as PaymentHistoryFilters['sort'])} value={filters.sort}><option value="date_desc">Newest first</option><option value="date_asc">Oldest first</option><option value="amount_desc">Amount: high to low</option><option value="amount_asc">Amount: low to high</option></select></label>
        </div>
      )}

      {notice && <p className="people-notice" role="status">{notice}</p>}
      {error && <p className="people-form__alert" role="alert">{error}</p>}
      {receiptError && <p className="people-form__alert" role="alert">{receiptError}</p>}
      {messageError && <p className="people-form__alert" role="alert">{messageError}</p>}

      {loading ? <p className="payment-history__state">Loading payment history…</p> : payments.length ? (
        <>
          <div className="payment-history__table-scroll">
            <table className="payment-history__table">
              <thead><tr>{!transactionId && <th>Person</th>}<th>Date</th><th>Transaction</th><th>Amount</th><th>Method</th><th>Reference</th><th>Notes</th><th>Receipt</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
              <tbody>
                {payments.map((payment) => (
                  <tr key={payment.id}>
                    {!transactionId && <td>{payment.person_name}</td>}
                    <td>{formatDate(payment.payment_date)}</td>
                    <td>{payment.description}</td>
                    <td className={payment.transaction_type === 'lent' ? 'positive' : 'pending'}>{formatCurrency(payment.payment_amount)}</td>
                    <td>{payment.payment_method}</td>
                    <td>{payment.reference_number || '—'}</td>
                    <td>{payment.notes || '—'}</td>
                    <td><button className="payment-receipt-link" onClick={() => void handleReceipt(payment.id, 'preview')} type="button">{payment.receipt_number}</button></td>
                    <td><PaymentActions onDelete={() => setDeleting(payment)} onEdit={() => setEditing(payment)} onMessage={() => void prepareWhatsAppMessage(payment.id)} onReceipt={(action) => void handleReceipt(payment.id, action)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="payment-history__mobile">
            {payments.map((payment) => (
              <article className="payment-history__mobile-card" key={payment.id}>
                <header><span><strong>{payment.person_name}</strong><small>{formatDate(payment.payment_date)} · {payment.payment_method}</small></span><strong className={payment.transaction_type === 'lent' ? 'positive' : 'pending'}>{formatCurrency(payment.payment_amount)}</strong></header>
                <p>{payment.description}</p>
                {payment.reference_number && <small>Reference: {payment.reference_number}</small>}
                {payment.notes && <small>{payment.notes}</small>}
                <button className="payment-receipt-link" onClick={() => void handleReceipt(payment.id, 'preview')} type="button">Receipt {payment.receipt_number}</button>
                <PaymentActions onDelete={() => setDeleting(payment)} onEdit={() => setEditing(payment)} onMessage={() => void prepareWhatsAppMessage(payment.id)} onReceipt={(action) => void handleReceipt(payment.id, action)} />
              </article>
            ))}
          </div>
        </>
      ) : <p className="payment-history__state">No payments match this history.</p>}

      {editing && <EditPaymentForm onClose={() => setEditing(null)} onSave={(input) => savePayment(editing.id, input)} payment={editing} saving={busy} />}
      {deleting && (
        <Modal description="This payment will be removed from balances, with its change preserved in the audit history." onClose={() => busy ? undefined : setDeleting(null)} title="Delete payment?">
          <div className="financial-delete">
            <p>Delete <strong>{formatCurrency(deleting.payment_amount)}</strong> paid on {formatDate(deleting.payment_date)}?</p>
            <p>The receipt will no longer be available, but the deletion event will remain in the audit history.</p>
            <div className="modal__actions">
              <Button disabled={busy} onClick={() => setDeleting(null)} type="button" variant="secondary">Cancel</Button>
              <Button className="button--danger" disabled={busy} onClick={() => void confirmDelete()} type="button">{busy ? 'Deleting…' : 'Delete payment'}</Button>
            </div>
          </div>
        </Modal>
      )}
      {preview && <Modal description="Preview of the saved payment receipt." onClose={() => setPreview(null)} title={`Receipt ${preview.receiptNumber}`}><iframe className="payment-receipt-preview" src={preview.url} title={`Payment receipt ${preview.receiptNumber}`} /></Modal>}
      {messageDraft && <WhatsAppPreviewModal draft={messageDraft} onClose={() => setMessageDraft(null)} onSent={() => setMessageDraft(null)} />}
    </section>
  )
}

function PaymentActions({
  onEdit,
  onDelete,
  onMessage,
  onReceipt,
}: {
  onEdit: () => void
  onDelete: () => void
  onMessage: () => void
  onReceipt: (action: 'preview' | 'download' | 'print') => void
}) {
  return (
    <div className="payment-history__actions">
      <button aria-label="Preview receipt" className="icon-button" onClick={() => onReceipt('preview')} title="Preview receipt" type="button"><Eye size={14} /></button>
      <button aria-label="Download receipt PDF" className="icon-button" onClick={() => onReceipt('download')} title="Download receipt" type="button"><Download size={14} /></button>
      <button aria-label="Print receipt" className="icon-button" onClick={() => onReceipt('print')} title="Print receipt" type="button"><Printer size={14} /></button>
      <button aria-label="Prepare WhatsApp payment message" className="icon-button" onClick={onMessage} title="Prepare WhatsApp message" type="button"><MessageCircle size={14} /></button>
      <button aria-label="Edit payment" className="icon-button" onClick={onEdit} title="Edit payment" type="button"><Pencil size={14} /></button>
      <button aria-label="Delete payment" className="icon-button financial-delete-button" onClick={onDelete} title="Delete payment" type="button"><Trash2 size={14} /></button>
    </div>
  )
}

function EditPaymentForm({
  payment,
  onClose,
  onSave,
  saving,
}: {
  payment: PaymentHistoryRecord
  onClose: () => void
  onSave: (input: FinancialPaymentInput) => Promise<void>
  saving: boolean
}) {
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)
    try {
      await onSave({
        payment_amount: Number(formData.get('payment_amount')),
        payment_date: String(formData.get('payment_date') ?? ''),
        payment_method: String(formData.get('payment_method') ?? ''),
        reference_number: String(formData.get('reference_number') ?? '') || null,
        notes: String(formData.get('notes') ?? '') || null,
      })
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not update this payment.')
    }
  }

  return (
    <Modal description={`Receipt ${payment.receipt_number} stays attached to this payment.`} onClose={() => saving ? undefined : onClose()} title="Edit payment">
      <form className="financial-form" onSubmit={(event) => void submit(event)}>
        <p className="financial-balance-hint">{payment.person_name} · {payment.description}<br />Original transaction amount: <strong>{formatCurrency(payment.original_amount)}</strong></p>
        <Field defaultValue={payment.payment_amount} label="Payment amount (रु)" max={payment.remaining_balance + payment.payment_amount} min="0.01" name="payment_amount" required step="0.01" type="number" />
        <Field defaultValue={payment.payment_date} label="Payment date" min={payment.transaction_date.slice(0, 10)} name="payment_date" required type="date" />
        <label className="field"><span className="field__label">Payment method</span><select className="field__input" defaultValue={payment.payment_method} name="payment_method" required>{PAYMENT_METHODS.map((method) => <option key={method} value={method}>{method}</option>)}</select></label>
        <Field defaultValue={payment.reference_number ?? ''} label="Reference number (optional)" maxLength={120} name="reference_number" />
        <label className="field"><span className="field__label">Notes (optional)</span><textarea className="field__input financial-textarea" defaultValue={payment.notes ?? ''} maxLength={2000} name="notes" rows={3} /></label>
        {error && <p className="people-form__alert" role="alert">{error}</p>}
        <div className="modal__actions"><Button disabled={saving} onClick={onClose} type="button" variant="secondary">Cancel</Button><Button disabled={saving} type="submit">{saving ? 'Saving…' : 'Save payment'}</Button></div>
      </form>
    </Modal>
  )
}
