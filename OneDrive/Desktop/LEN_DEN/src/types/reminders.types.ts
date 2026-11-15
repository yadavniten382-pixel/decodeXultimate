import type { TransactionType } from './database.types'

export type MessageType =
  | 'money_lent'
  | 'money_borrowed'
  | 'payment_received'
  | 'payment_paid'
  | 'upcoming_reminder'
  | 'overdue_reminder'

export type ReminderStatus = 'pending' | 'processing' | 'sent' | 'completed' | 'failed' | 'cancelled'
export type DeliveryStatus =
  | 'scheduled'
  | 'queued'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'manual_initiated'
  | 'cancelled'
export type ReminderChannel = 'whatsapp' | 'manual_whatsapp'
export type MessageLanguage = 'en' | 'ne'

export type ReminderRecord = {
  id: string
  user_id: string
  person_id: string
  transaction_id: string
  reminder_date: string
  reminder_time: string
  timezone: string
  scheduled_at: string
  channel: ReminderChannel
  language: MessageLanguage
  message: string
  notes: string | null
  status: ReminderStatus
  delivery_status: DeliveryStatus
  attempt_count: number
  last_attempt_at: string | null
  last_error: string | null
  sent_at: string | null
  rule_id: string | null
  created_at: string
}

export type ReminderView = ReminderRecord & {
  person_name: string
  phone: string | null
  description: string
  transaction_type: TransactionType
  amount: number
  remaining_balance: number
  due_date: string | null
}

export type ReminderRule = {
  id: string
  user_id: string
  days_from_due: number
  reminder_time: string
  timezone: string
  language: MessageLanguage
  channel: ReminderChannel
  enabled: boolean
}

export type ReminderInput = {
  person_id: string
  transaction_id: string
  reminder_date: string
  reminder_time: string
  timezone: string
  channel: ReminderChannel
  language: MessageLanguage
  message: string
  notes: string | null
}

export type MessageDraft = {
  message_type: MessageType
  person_id: string
  transaction_id: string
  payment_id?: string | null
  reminder_id?: string | null
  language: MessageLanguage
  message: string
  recipient_name: string
  recipient_phone: string | null
}

export type MessageHistoryRecord = {
  id: string
  person_id: string
  transaction_id: string | null
  payment_id: string | null
  reminder_id: string | null
  message_type: MessageType
  message_content: string
  recipient_phone: string
  delivery_status: DeliveryStatus | 'draft'
  api_message_id: string | null
  failure_reason: string | null
  sent_at: string | null
  created_at: string
}
