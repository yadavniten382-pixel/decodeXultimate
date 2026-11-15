import { useState, type FormEvent } from 'react'
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { Modal } from '../ui/Modal'

type AddTransactionModalProps = {
  onClose: () => void
}

export function AddTransactionModal({ onClose }: AddTransactionModalProps) {
  const [notice, setNotice] = useState('')

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNotice('This is a UI preview. Nothing has been saved.')
  }

  return (
    <Modal
      description="Explore the form. Saving is not connected in this demo."
      onClose={onClose}
      title="Add a transaction"
    >
      <form className="transaction-form" onSubmit={handleSubmit}>
        <fieldset className="transaction-kind">
          <legend className="field__label">Transaction type</legend>
          <label className="transaction-kind__option">
            <input defaultChecked name="transaction-type" type="radio" value="lent" />
            <span><ArrowUpRight size={17} /> I lent money</span>
          </label>
          <label className="transaction-kind__option">
            <input name="transaction-type" type="radio" value="borrowed" />
            <span><ArrowDownLeft size={17} /> I borrowed money</span>
          </label>
        </fieldset>
        <Field hint="Enter the amount in Nepali rupees." label="Amount (रु)" min="0" name="amount" placeholder="0" required step="1" type="number" />
        <Field label="Person" name="person" placeholder="Who is this with?" required />
        <div className="form-grid">
          <Field label="Date" name="date" type="date" />
          <Field label="Due date" name="due-date" type="date" />
        </div>
        <Field label="Note (optional)" name="note" placeholder="Add a short note" />
        {notice && <p aria-live="polite" className="form-notice">{notice}</p>}
        <div className="modal__actions">
          <Button onClick={onClose} type="button" variant="secondary">Cancel</Button>
          <Button type="submit">Preview form</Button>
        </div>
      </form>
    </Modal>
  )
}
