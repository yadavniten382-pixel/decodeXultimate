import { useState, type FormEvent } from 'react'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { Modal } from '../ui/Modal'
import type { PersonInput, PersonSummary } from '../../types/people.types'

type Props = {
  person?: PersonSummary
  onClose: () => void
  onSave: (input: PersonInput) => Promise<void>
}

type Errors = Partial<Record<keyof PersonInput, string>>

function validate(input: PersonInput): Errors {
  const errors: Errors = {}
  const name = input.full_name.trim()
  const phone = input.phone.trim()
  const digits = phone.replace(/\D/g, '')
  if (!name) errors.full_name = 'Enter the person’s full name.'
  else if (name.length > 120) errors.full_name = 'Name must be 120 characters or fewer.'
  if (!phone) errors.phone = 'Enter a phone number.'
  else if (!/^\+?[0-9\s().-]+$/.test(phone) || digits.length < 7 || digits.length > 15) {
    errors.phone = 'Use 7 to 15 digits. You can include a country code.'
  }
  if ((input.address?.length ?? 0) > 240) errors.address = 'Address must be 240 characters or fewer.'
  if ((input.notes?.length ?? 0) > 2000) errors.notes = 'Notes must be 2,000 characters or fewer.'
  return errors
}

export function PersonFormModal({ person, onClose, onSave }: Props) {
  const [fullName, setFullName] = useState(person?.full_name ?? '')
  const [phone, setPhone] = useState(person?.phone ?? '')
  const [address, setAddress] = useState(person?.address ?? '')
  const [notes, setNotes] = useState(person?.notes ?? '')
  const [errors, setErrors] = useState<Errors>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const input: PersonInput = {
      full_name: fullName.trim(),
      phone: phone.trim(),
      address: address.trim() || null,
      notes: notes.trim() || null,
    }
    const nextErrors = validate(input)
    setErrors(nextErrors)
    setFormError('')
    if (Object.keys(nextErrors).length) return

    setSaving(true)
    try {
      await onSave(input)
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not save this person. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      description="Keep each person’s profile in one place."
      onClose={saving ? () => undefined : onClose}
      title={person ? 'Edit person' : 'Add a person'}
    >
      <form className="people-form" noValidate onSubmit={submit}>
        <div className="people-form__field">
          <Field autoComplete="name" aria-invalid={Boolean(errors.full_name)} label="Full name" maxLength={120} name="full_name" onChange={(event) => setFullName(event.target.value)} placeholder="e.g. Maya Sharma" required value={fullName} />
          {errors.full_name && <span className="people-form__error">{errors.full_name}</span>}
        </div>
        <div className="people-form__field">
          <Field autoComplete="tel" aria-invalid={Boolean(errors.phone)} inputMode="tel" label="Phone number" maxLength={25} name="phone" onChange={(event) => setPhone(event.target.value)} placeholder="e.g. +977 98XXXXXXXX" required value={phone} />
          {errors.phone && <span className="people-form__error">{errors.phone}</span>}
        </div>
        <div className="people-form__field">
          <label className="field" htmlFor="person-address">
            <span className="field__label">Address <span className="people-form__optional">Optional</span></span>
            <textarea aria-invalid={Boolean(errors.address)} className="field__input field__textarea" id="person-address" maxLength={240} onChange={(event) => setAddress(event.target.value)} placeholder="Street, city, or area" rows={2} value={address} />
          </label>
          {errors.address && <span className="people-form__error">{errors.address}</span>}
        </div>
        <div className="people-form__field">
          <label className="field" htmlFor="person-notes">
            <span className="field__label">Notes <span className="people-form__optional">Optional</span></span>
            <textarea aria-invalid={Boolean(errors.notes)} className="field__input field__textarea" id="person-notes" maxLength={2000} onChange={(event) => setNotes(event.target.value)} placeholder="Anything you’d like to remember" rows={3} value={notes} />
          </label>
          {errors.notes && <span className="people-form__error">{errors.notes}</span>}
        </div>
        {formError && <p className="people-form__alert" role="alert">{formError}</p>}
        <div className="modal__actions">
          <Button disabled={saving} onClick={onClose} type="button" variant="secondary">Cancel</Button>
          <Button disabled={saving} type="submit">{saving ? 'Saving…' : person ? 'Save changes' : 'Add person'}</Button>
        </div>
      </form>
    </Modal>
  )
}
