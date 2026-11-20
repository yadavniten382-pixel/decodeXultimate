import { jsPDF } from 'jspdf'
import type { PaymentHistoryRecord } from '../types/financial.types'

type ReceiptData = Omit<PaymentHistoryRecord, 'total_count'>

function currency(value: number) {
  return `NPR ${new Intl.NumberFormat('en-NP', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)}`
}

function date(value: string) {
  return new Intl.DateTimeFormat('en', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  }).format(new Date(`${value.slice(0, 10)}T00:00:00`))
}

export function createPaymentReceiptPdf(payment: ReceiptData) {
  const pdf = new jsPDF({ format: 'a4', unit: 'mm' })
  const pageWidth = pdf.internal.pageSize.getWidth()
  const left = 20
  const right = pageWidth - 20
  const receiptTitle = payment.transaction_type === 'lent' ? 'PAYMENT RECEIVED' : 'PAYMENT PAID'
  let y = 22

  pdf.setFillColor(29, 78, 145)
  pdf.roundedRect(left, y, 11, 11, 2, 2, 'F')
  pdf.setTextColor(255, 255, 255)
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(11)
  pdf.text('L', left + 3.6, y + 7.7)
  pdf.setTextColor(16, 42, 86)
  pdf.setFontSize(16)
  pdf.text('LEN_DEN', left + 15, y + 5.2)
  pdf.setTextColor(112, 124, 142)
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(9)
  pdf.text('MONEY MANAGER', left + 15, y + 9.2)
  pdf.setTextColor(29, 78, 145)
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(15)
  pdf.text(receiptTitle, right, y + 5.5, { align: 'right' })
  pdf.setTextColor(90, 104, 126)
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(9)
  pdf.text(payment.receipt_number, right, y + 10, { align: 'right' })

  y += 22
  pdf.setDrawColor(225, 231, 240)
  pdf.line(left, y, right, y)
  y += 12

  const rows: Array<[string, string]> = [
    ['Payment date', date(payment.payment_date)],
    ['Person', payment.person_name],
    ...(payment.phone ? [['Phone', payment.phone] as [string, string]] : []),
    ['Transaction type', payment.transaction_type === 'lent' ? 'Money Lent' : 'Money Borrowed'],
    ['Transaction description', payment.description],
    ['Original transaction amount', currency(payment.original_amount)],
    ['Previously paid', currency(payment.previous_paid)],
    ['This payment', currency(payment.payment_amount)],
    ['Total paid after this payment', currency(payment.total_paid_after)],
    ['Remaining balance', currency(payment.remaining_balance)],
    ['Payment method', payment.payment_method],
    ...(payment.reference_number ? [['Reference number', payment.reference_number] as [string, string]] : []),
    ...(payment.notes ? [['Notes', payment.notes] as [string, string]] : []),
  ]

  const labelWidth = 65
  for (const [label, value] of rows) {
    const wrapped = pdf.splitTextToSize(value, right - left - labelWidth - 5)
    const rowHeight = Math.max(8, wrapped.length * 5 + 2)
    if (y + rowHeight > 260) {
      pdf.addPage()
      y = 22
    }

    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(9)
    pdf.setTextColor(112, 124, 142)
    pdf.text(label, left, y)
    pdf.setFont('helvetica', 'bold')
    pdf.setTextColor(42, 55, 75)
    pdf.text(wrapped, left + labelWidth, y)
    y += rowHeight
  }

  y = Math.max(y + 8, 262)
  if (y > 270) {
    pdf.addPage()
    y = 22
  }
  pdf.setDrawColor(225, 231, 240)
  pdf.line(left, y, right, y)
  y += 8
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(8)
  pdf.setTextColor(130, 140, 153)
  pdf.text(`Generated ${new Intl.DateTimeFormat('en', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date())}`, left, y)
  pdf.text('LEN_DEN · Money, made clear', right, y, { align: 'right' })

  return pdf
}
