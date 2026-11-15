import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { formatCurrency } from '../../lib/formatCurrency'
import { listOpenFinancialTransactions } from '../../services/financial.service'
import { useAuth } from '../../hooks/useAuth'
import type { FinancialPaymentInput, ManagedTransaction } from '../../types/financial.types'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { Modal } from '../ui/Modal'

const PAYMENT_METHODS = ['Cash', 'Bank Transfer', 'eSewa', 'Khalti', 'Other']

type RecordPaymentFormProps = {
  initialTransaction: ManagedTransaction
  onClose: () => void
  onSave: (transactionId: string, input: FinancialPaymentInput, idempotencyKey: string) => Promise<void>
}

function localDate() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export function RecordPaymentForm({ initialTransaction, onClose, onSave }: RecordPaymentFormProps) {
  const { user } = useAuth()
  const [transactions, setTransactions] = useState<ManagedTransaction[]>([])
  const [transactionId, setTransactionId] = useState(initialTransaction.id)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [idempotencyKey] = useState(() => crypto.randomUUID())
  const selectedTransaction = useMemo(
    () => transactions.find((transaction) => transaction.id === transactionId) ?? initialTransaction,
    [transactions, transactionId, initialTransaction],
  )

  useEffect(() => {
    let active = true
    if (!user) {
      setTransactions([initialTransaction])
      setLoading(false)
      return () => { active = false }
    }
    listOpenFinancialTransactions(initialTransaction.transaction_type, user.id)
      .then((rows) => {
        if (!active) return
        if (!rows.some((transaction) => transaction.id === initialTransaction.id)) rows.unshift(initialTransaction)
        setTransactions(rows)
      })
      .catch((loadError: unknown) => {
        if (active) {
          setTransactions([initialTransaction])
          setError(loadError instanceof Error ? loadError.message : 'Could not load open transactions.')
        }
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [initialTransaction, user?.id])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || selectedTransaction.remaining_balance <= 0) return
    const formData = new FormData(event.currentTarget)
    const input: FinancialPaymentInput = {
      payment_amount: Number(formData.get('payment_amount')),
      payment_date: String(formData.get('payment_date') ?? ''),
      payment_method: String(formData.get('payment_method') ?? ''),
      reference_number: String(formData.get('reference_number') ?? '') || null,
      notes: String(formData.get('notes') ?? '') || null,
    }

    setSaving(true)
    setError('')
    try {
      await onSave(selectedTransaction.id, input, idempotencyKey)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not record this payment.')
    } finally {
      setSaving(false)
    }
  }

  const isLent = selectedTransaction.transaction_type === 'lent'
  const paidBefore = selectedTransaction.amount_repaid

  return (
    <Modal
      description={isLent ? 'Record money received against a lending transaction.' : 'Record money paid against a borrowing transaction.'}
      onClose={() => saving ? undefined : onClose()}
      title={isLent ? 'Record payment received' : 'Record payment paid'}
    >
      <form className="financial-form" onSubmit={(event) => void submit(event)}>
        <label className="field" htmlFor="payment-transaction">
          <span className="field__label">Transaction</span>
          <select
            className="field__input"
            disabled={loading || saving}
            id="payment-transaction"
            onChange={(event) => setTransactionId(event.target.value)}
            value={transactionId}
          >
            {transactions.map((transaction) => (
              <option key={transaction.id} value={transaction.id}>
                {transaction.person_name} · {transaction.description} · {formatCurrency(transaction.remaining_balance)} remaining
              </option>
            ))}
          </select>
        </label>

        <div className="financial-payment-context">
          <strong>{selectedTransaction.person_name}</strong>
          {selectedTransaction.phone && <span>{selectedTransaction.phone}</span>}
          <span>{selectedTransaction.description}</span>
          <dl>
            <div><dt>Original amount</dt><dd>{formatCurrency(selectedTransaction.amount)}</dd></div>
            <div><dt>Previously {isLent ? 'received' : 'paid'}</dt><dd>{formatCurrency(paidBefore)}</dd></div>
            <div><dt>Outstanding balance</dt><dd>{formatCurrency(selectedTransaction.remaining_balance)}</dd></div>
          </dl>
        </div>

        <Field label="Payment amount (रु)" max={selectedTransaction.remaining_balance} min="0.01" name="payment_amount" placeholder="0.00" required step="0.01" type="number" />
        <div className="form-grid">
          <Field defaultValue={localDate()} label="Payment date" min={selectedTransaction.transaction_date} name="payment_date" required type="date" />
          <label className="field" htmlFor="payment-method">
            <span className="field__label">Payment method</span>
            <select className="field__input" defaultValue="Cash" id="payment-method" name="payment_method" required>
              {PAYMENT_METHODS.map((method) => <option key={method} value={method}>{method}</option>)}
            </select>
          </label>
        </div>
        <Field label="Reference number (optional)" maxLength={120} name="reference_number" placeholder="Bank or wallet reference" />
        <label className="field" htmlFor="payment-notes">
          <span className="field__label">Notes (optional)</span>
          <textarea className="field__input financial-textarea" id="payment-notes" maxLength={2000} name="notes" rows={3} />
        </label>
        {error && <p className="people-form__alert" role="alert">{error}</p>}
        <div className="modal__actions">
          <Button disabled={saving} onClick={onClose} type="button" variant="secondary">Cancel</Button>
          <Button disabled={saving || loading || selectedTransaction.remaining_balance <= 0} type="submit">{saving ? 'Saving…' : 'Save payment'}</Button>
        </div>
      </form>
    </Modal>
  )
}
