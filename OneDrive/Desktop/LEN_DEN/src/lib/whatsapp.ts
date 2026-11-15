import { formatCurrency } from './formatCurrency'
import type { MessageLanguage, MessageType } from '../types/reminders.types'

export function normalizeWhatsAppPhone(value: string | null | undefined): string | null {
  const raw = value?.trim()
  if (!raw || !/^[+0-9\s().-]+$/.test(raw)) return null
  let digits = raw.replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  if (digits.startsWith('977')) {
    const local = digits.slice(3)
    return local.length === 10 && local.startsWith('9') ? digits : null
  }
  if (raw.startsWith('+')) {
    if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return null
    return digits
  }
  if (digits.length === 10 && digits.startsWith('9')) return `977${digits}`
  if (digits.length >= 8 && digits.length <= 15 && !digits.startsWith('0')) return digits
  return null
}

type MessageFacts = {
  personName: string
  transactionType: 'lent' | 'borrowed'
  description: string
  transactionAmount: number
  transactionDate: string
  dueDate: string | null
  paymentAmount?: number
  paymentDate?: string
  totalPaid?: number
  balance: number
  receiptNumber?: string | null
  overdueDays?: number
}

function formatDate(value: string, language: MessageLanguage) {
  return new Intl.DateTimeFormat(language === 'ne' ? 'ne-NP' : 'en-NP', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`))
}

export function createMessageText(type: MessageType, facts: MessageFacts, language: MessageLanguage) {
  const amount = (value: number) => formatCurrency(value)
  const due = facts.dueDate ? formatDate(facts.dueDate, language) : null
  let lines: string[]

  if (language === 'ne') {
    switch (type) {
      case 'money_lent':
        lines = [`नमस्ते ${facts.personName},`, `तपाईंलाई ${amount(facts.transactionAmount)} ऋण दिएको रेकर्ड छ (${facts.description}, ${formatDate(facts.transactionDate, language)})।`, ...(due ? [`तिर्नुपर्ने मिति: ${due}।`] : []), `बाँकी रकम: ${amount(facts.balance)}।`]
        break
      case 'money_borrowed':
        lines = [`नमस्ते ${facts.personName},`, `${facts.description} का लागि ${amount(facts.transactionAmount)} ऋण लिएको रेकर्ड छ (${formatDate(facts.transactionDate, language)})।`, ...(due ? [`तिर्नुपर्ने मिति: ${due}।`] : []), `बाँकी रकम: ${amount(facts.balance)}।`]
        break
      case 'payment_received':
      case 'payment_paid':
        lines = [`नमस्ते ${facts.personName},`, `${formatDate(facts.paymentDate ?? facts.transactionDate, language)} मा ${amount(facts.paymentAmount ?? 0)} ${type === 'payment_received' ? 'प्राप्त भयो' : 'भुक्तानी गरियो'}।`, `जम्मा भुक्तानी: ${amount(facts.totalPaid ?? 0)}।`, `बाँकी रकम: ${amount(facts.balance)}।`, ...(facts.receiptNumber ? [`रसिद: ${facts.receiptNumber}।`] : [])]
        break
      case 'upcoming_reminder':
        lines = [`नमस्ते ${facts.personName},`, `${facts.description} सम्बन्धी ${amount(facts.balance)} बाँकी रकमको विनम्र सम्झना।`, ...(due ? [`तिर्नुपर्ने मिति: ${due}।`] : [])]
        break
      case 'overdue_reminder':
        lines = [`नमस्ते ${facts.personName},`, `${facts.description} सम्बन्धी ${amount(facts.balance)} रकम ${facts.overdueDays ?? 0} दिनदेखि बाँकी छ।`, ...(due ? [`मूल तिर्नुपर्ने मिति: ${due}।`] : [])]
        break
    }
  } else {
    switch (type) {
      case 'money_lent':
        lines = [`Hello ${facts.personName},`, `A loan of ${amount(facts.transactionAmount)} is recorded for ${facts.description} on ${formatDate(facts.transactionDate, language)}.`, ...(due ? [`Due date: ${due}.`] : []), `Outstanding balance: ${amount(facts.balance)}.`]
        break
      case 'money_borrowed':
        lines = [`Hello ${facts.personName},`, `A borrowing of ${amount(facts.transactionAmount)} is recorded for ${facts.description} on ${formatDate(facts.transactionDate, language)}.`, ...(due ? [`Due date: ${due}.`] : []), `Outstanding balance: ${amount(facts.balance)}.`]
        break
      case 'payment_received':
      case 'payment_paid':
        lines = [`Hello ${facts.personName},`, `${amount(facts.paymentAmount ?? 0)} was ${type === 'payment_received' ? 'received' : 'paid'} on ${formatDate(facts.paymentDate ?? facts.transactionDate, language)}.`, `Total paid: ${amount(facts.totalPaid ?? 0)}.`, `Remaining balance: ${amount(facts.balance)}.`, ...(facts.receiptNumber ? [`Receipt: ${facts.receiptNumber}.`] : [])]
        break
      case 'upcoming_reminder':
        lines = [`Hello ${facts.personName},`, `A polite reminder that ${amount(facts.balance)} remains outstanding for ${facts.description}.`, ...(due ? [`The due date is ${due}.`] : [])]
        break
      case 'overdue_reminder':
        lines = [`Hello ${facts.personName},`, `${amount(facts.balance)} remains outstanding for ${facts.description}, overdue by ${facts.overdueDays ?? 0} days.`, ...(due ? [`The original due date was ${due}.`] : [])]
        break
    }
  }

  return `${lines.join('\n')}\n\nBy LEN_DEN Money Manager`
}

export function messageTypeForTransaction(type: 'lent' | 'borrowed'): MessageType {
  return type === 'lent' ? 'money_lent' : 'money_borrowed'
}

export function paymentMessageType(type: 'lent' | 'borrowed'): MessageType {
  return type === 'lent' ? 'payment_received' : 'payment_paid'
}
