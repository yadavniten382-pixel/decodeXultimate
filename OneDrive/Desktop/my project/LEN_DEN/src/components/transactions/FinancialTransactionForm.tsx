import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { Modal } from '../ui/Modal'
import type { FinancialPerson, FinancialTransactionInput, ManagedTransaction } from '../../types/financial.types'
import type { TransactionType } from '../../types/database.types'

type FinancialTransactionFormProps = {
  direction: TransactionType
  people: FinancialPerson[]
  transaction?: ManagedTransaction
  onClose: () => void
  onSave: (input: FinancialTransactionInput) => Promise<void>
}

function localDate(value?: string | null) {
  if (value) return value.slice(0, 10)
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export function FinancialTransactionForm({
  direction,
  people,
  transaction,
  onClose,
  onSave,
}: FinancialTransactionFormProps) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const isLent = direction === 'lent'
  const title = transaction ? 'Edit transaction' : isLent ? 'Add money lent' : 'Add money borrowed'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const formData = new FormData(event.currentTarget)
    const amount = Number(formData.get('amount'))
    const input: FinancialTransactionInput = {
      person_id: String(formData.get('person_id') ?? ''),
      transaction_type: direction,
      amount,
      description: String(formData.get('description') ?? ''),
      transaction_date: String(formData.get('transaction_date') ?? ''),
      due_date: String(formData.get('due_date') ?? '') || null,
      notes: String(formData.get('notes') ?? '') || null,
    }

    setSaving(true)
    setError('')
    try {
      await onSave(input)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save this transaction.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      description={isLent ? 'Record money you gave to someone.' : 'Record money you received from someone.'}
      onClose={() => saving ? undefined : onClose()}
      title={title}
    >
      {people.length === 0 ? (
        <div className="financial-empty-people">
          <p>Add a permanent person profile before recording a transaction.</p>
          <Link className="text-link" to="/people">Go to People</Link>
        </div>
      ) : (
        <form className="financial-form" onSubmit={submit}>
          <label className="field" htmlFor="financial-person">
            <span className="field__label">Person</span>
            <select className="field__input" defaultValue={transaction?.person_id ?? ''} id="financial-person" name="person_id" required>
              <option disabled value="">Choose a person</option>
              {people.map((person) => (
                <option key={person.id} value={person.id}>{person.full_name}{person.phone ? ` · ${person.phone}` : ''}</option>
              ))}
            </select>
          </label>
          <Field
            defaultValue={transaction?.description ?? ''}
            label="Description"
            maxLength={200}
            name="description"
            placeholder={isLent ? 'What was the money for?' : 'What did you borrow it for?'}
            required
          />
          <Field
            defaultValue={transaction?.amount ?? ''}
            hint="Enter the amount in Nepali rupees."
            label="Amount (रु)"
            min="0.01"
            name="amount"
            placeholder="0.00"
            required
            step="0.01"
            type="number"
          />
          <div className="form-grid">
            <Field defaultValue={localDate(transaction?.transaction_date)} label="Transaction date" name="transaction_date" required type="date" />
            <Field defaultValue={transaction ? transaction.due_date ?? '' : ''} label="Due date (optional)" name="due_date" type="date" />
          </div>
          <label className="field" htmlFor="financial-notes">
            <span className="field__label">Notes (optional)</span>
            <textarea className="field__input financial-textarea" defaultValue={transaction?.notes ?? ''} id="financial-notes" maxLength={2000} name="notes" rows={3} />
          </label>
          {error && <p className="people-form__alert" role="alert">{error}</p>}
          <div className="modal__actions">
            <Button disabled={saving} onClick={onClose} type="button" variant="secondary">Cancel</Button>
            <Button disabled={saving} type="submit">{saving ? 'Saving…' : transaction ? 'Save changes' : 'Save transaction'}</Button>
          </div>
        </form>
      )}
    </Modal>
  )
}
