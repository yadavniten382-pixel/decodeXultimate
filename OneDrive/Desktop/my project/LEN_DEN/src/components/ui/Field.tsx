import type { InputHTMLAttributes } from 'react'

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string
  hint?: string
}

export function Field({ label, hint, id, ...props }: FieldProps) {
  const fieldId = id ?? props.name

  return (
    <label className="field" htmlFor={fieldId}>
      <span className="field__label">{label}</span>
      <input className="field__input" id={fieldId} {...props} />
      {hint && <span className="field__hint">{hint}</span>}
    </label>
  )
}
