import { useEffect, useState } from 'react'
import { ExternalLink, Send } from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { normalizeWhatsAppPhone } from '../../lib/whatsapp'
import {
  createWhatsAppLink,
  getWhatsAppConfiguration,
  logManualWhatsAppInitiation,
  sendOfficialWhatsAppMessage,
} from '../../services/reminders.service'
import type { MessageDraft } from '../../types/reminders.types'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'

type Props = {
  draft: MessageDraft
  onClose: () => void
  onSent?: () => void
}

export function WhatsAppPreviewModal({ draft, onClose, onSent }: Props) {
  const { user } = useAuth()
  const [message, setMessage] = useState(draft.message)
  const [apiConfigured, setApiConfigured] = useState(false)
  const [apiLanguages, setApiLanguages] = useState<string[]>([])
  const [configurationLoaded, setConfigurationLoaded] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [consentConfirmed, setConsentConfirmed] = useState(false)
  const [idempotencyKey] = useState(() => crypto.randomUUID())
  const messageHasFooter = message.endsWith('By LEN_DEN Money Manager')
  const offline = typeof navigator !== 'undefined' && !navigator.onLine

  useEffect(() => {
    let active = true
    getWhatsAppConfiguration()
      .then((configuration) => {
        if (active) setApiConfigured(configuration.configured)
        if (active) setApiLanguages(configuration.template_languages)
      })
      .catch(() => {
        if (active) setApiConfigured(false)
        if (active) setApiLanguages([])
      })
      .finally(() => { if (active) setConfigurationLoaded(true) })
    return () => { active = false }
  }, [])

  async function sendOfficial() {
    if (offline) {
      setError('You are offline. WhatsApp messages are not sent from offline mode.')
      return
    }
    if (sending || !consentConfirmed) return
    setSending(true)
    setError('')
    setNotice('')
    try {
      const result = await sendOfficialWhatsAppMessage(draft, idempotencyKey)
      setNotice(result.delivery_status === 'sent'
        ? 'WhatsApp accepted the approved template. Delivery will update if a webhook status arrives.'
        : 'Message request recorded.')
      onSent?.()
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : 'Could not send this WhatsApp template.')
    } finally {
      setSending(false)
    }
  }

  async function openManualWhatsApp() {
    if (offline) {
      setError('You are offline. WhatsApp messages cannot be initiated from offline mode.')
      return
    }
    if (!user || sending || !consentConfirmed) return
    setSending(true)
    setError('')
    setNotice('')
    try {
      const url = createWhatsAppLink(draft.recipient_phone, message)
      const opened = window.open(url, '_blank')
      if (!opened) throw new Error('Allow pop-ups to open WhatsApp.')
      opened.opener = null
      await logManualWhatsAppInitiation({ ...draft, message })
      setNotice('WhatsApp opened. The message is only recorded as manually initiated; confirm sending in WhatsApp.')
      onSent?.()
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : 'Could not open WhatsApp.')
    } finally {
      setSending(false)
    }
  }

  return (
    <Modal
      description="Review the recipient and exact message before choosing how to send it."
      onClose={() => sending ? undefined : onClose()}
      title="WhatsApp message preview"
    >
      <div className="whatsapp-preview">
        <dl>
          <div><dt>Recipient</dt><dd>{draft.recipient_name}</dd></div>
          <div><dt>Phone</dt><dd>{draft.recipient_phone || 'No phone number'}</dd></div>
        </dl>
        <label className="field" htmlFor="whatsapp-message-preview">
          <span className="field__label">Message</span>
          <textarea
            className="field__input financial-textarea"
            id="whatsapp-message-preview"
            maxLength={4000}
            onChange={(event) => setMessage(event.target.value)}
            rows={8}
            value={message}
          />
        </label>
        <p className="form-notice">Manual WhatsApp uses the edited preview. Official API messages must use an approved template and cannot be freely edited.</p>
        {!messageHasFooter && <p className="people-form__alert" role="alert">Keep the exact footer “By LEN_DEN Money Manager” at the end of the message.</p>}
        <label className="whatsapp-preview__consent">
          <input checked={consentConfirmed} onChange={(event) => setConsentConfirmed(event.target.checked)} type="checkbox" />
          <span>I have confirmed this person’s permission to contact them on WhatsApp.</span>
        </label>
        {!configurationLoaded ? <p className="payment-history__state">Checking official WhatsApp configuration…</p> : (!apiConfigured || !apiLanguages.includes(draft.language)) && (
          <p className="form-notice">Official WhatsApp is not configured. You can still open WhatsApp manually; this does not confirm delivery.</p>
        )}
        {offline && <p className="form-notice">You are offline. This message is not queued or sent; close this preview and try again after reconnecting.</p>}
        {error && <p className="people-form__alert" role="alert">{error}</p>}
        {notice && <p className="people-notice" role="status">{notice}</p>}
        <div className="modal__actions whatsapp-preview__actions">
          <Button disabled={sending} onClick={onClose} type="button" variant="secondary">Cancel</Button>
          {apiConfigured && apiLanguages.includes(draft.language) && (
            <Button disabled={offline || sending || !consentConfirmed || !messageHasFooter || !normalizeWhatsAppPhone(draft.recipient_phone)} onClick={() => void sendOfficial()} type="button">
              <Send size={15} /> {sending ? 'Sending…' : 'Send approved template'}
            </Button>
          )}
          <Button disabled={offline || sending || !consentConfirmed || !messageHasFooter || !normalizeWhatsAppPhone(draft.recipient_phone)} onClick={() => void openManualWhatsApp()} type="button" variant="secondary">
            <ExternalLink size={15} /> Open WhatsApp
          </Button>
        </div>
      </div>
    </Modal>
  )
}
