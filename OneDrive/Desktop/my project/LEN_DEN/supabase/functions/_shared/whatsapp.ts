import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

export type MessageType =
  | 'money_lent'
  | 'money_borrowed'
  | 'payment_received'
  | 'payment_paid'
  | 'upcoming_reminder'
  | 'overdue_reminder'

export type MessageLanguage = 'en' | 'ne'

export const corsHeaders = {
  'Access-Control-Allow-Origin': Deno.env.get('APP_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-reminder-cron-secret',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

export function createSupabaseClients() {
  const url = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anonKey || !serviceRoleKey) throw new Error('Supabase Edge Function secrets are incomplete.')
  return {
    userClient: createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } }),
    adminClient: createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }),
  }
}

export async function listTransactionPayments(adminClient: SupabaseClient, userId: string, transactionId: string) {
  const payments: Array<{
    id: string
    payment_amount: number
    payment_date: string
    receipt_number: string | null
    reference_number: string | null
  }> = []
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await adminClient
      .from('payments')
      .select('id, payment_amount, payment_date, receipt_number, reference_number')
      .eq('transaction_id', transactionId)
      .eq('user_id', userId)
      .order('id', { ascending: true })
      .range(offset, offset + 499)
    if (error) throw error
    payments.push(...(data ?? []))
    if ((data?.length ?? 0) < 500) return payments
  }
}

export function normalizePhone(value: string | null | undefined) {
  const raw = value?.trim()
  if (!raw || !/^[+0-9\s().-]+$/.test(raw)) return null
  let digits = raw.replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  if (digits.startsWith('977')) {
    const local = digits.slice(3)
    if (local.length === 10 && local.startsWith('9')) return digits
    return null
  }
  if (raw.startsWith('+')) {
    if (digits.length >= 8 && digits.length <= 15 && !digits.startsWith('0')) return digits
    return null
  }
  if (digits.length === 10 && digits.startsWith('9')) return `977${digits}`
  if (digits.length >= 8 && digits.length <= 15 && !digits.startsWith('0')) return digits
  return null
}

function formattedDate(value: string | null | undefined, language: MessageLanguage) {
  if (!value) return language === 'ne' ? 'तोकिएको छैन' : 'Not set'
  return new Intl.DateTimeFormat(language === 'ne' ? 'ne-NP' : 'en-NP', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`))
}

function currency(value: number) {
  return `रु ${new Intl.NumberFormat('en-NP', { maximumFractionDigits: 2 }).format(value)}`
}

type Facts = {
  personName: string
  transactionType: 'lent' | 'borrowed'
  transactionAmount: number
  description: string
  transactionDate: string
  dueDate: string | null
  balance: number
  paymentAmount?: number
  paymentDate?: string
  totalPaid?: number
  receiptNumber?: string | null
  overdueDays?: number
}

export function createMessage(type: MessageType, facts: Facts, language: MessageLanguage) {
  const due = formattedDate(facts.dueDate, language)
  if (language === 'ne') {
    switch (type) {
      case 'money_lent':
        return {
          text: `नमस्ते ${facts.personName}, ${facts.description} का लागि ${currency(facts.transactionAmount)} ऋण दिएको रेकर्ड छ (${formattedDate(facts.transactionDate, language)})। तिर्नुपर्ने मिति: ${due}। बाँकी रकम: ${currency(facts.balance)}।\n\nBy LEN_DEN Money Manager`,
          parameters: [facts.personName, currency(facts.transactionAmount), facts.description, formattedDate(facts.transactionDate, language), due, currency(facts.balance)],
        }
      case 'money_borrowed':
        return {
          text: `नमस्ते ${facts.personName}, ${facts.description} का लागि ${currency(facts.transactionAmount)} ऋण लिएको रेकर्ड छ (${formattedDate(facts.transactionDate, language)})। तिर्नुपर्ने मिति: ${due}। बाँकी रकम: ${currency(facts.balance)}।\n\nBy LEN_DEN Money Manager`,
          parameters: [facts.personName, currency(facts.transactionAmount), facts.description, formattedDate(facts.transactionDate, language), due, currency(facts.balance)],
        }
      case 'payment_received':
      case 'payment_paid':
        return {
          text: `नमस्ते ${facts.personName}, ${formattedDate(facts.paymentDate, language)} मा ${currency(facts.paymentAmount ?? 0)} ${type === 'payment_received' ? 'प्राप्त भयो' : 'भुक्तानी गरियो'}। जम्मा भुक्तानी: ${currency(facts.totalPaid ?? 0)}। बाँकी रकम: ${currency(facts.balance)}। रसिद: ${facts.receiptNumber || 'उपलब्ध छैन'}।\n\nBy LEN_DEN Money Manager`,
          parameters: [facts.personName, currency(facts.paymentAmount ?? 0), formattedDate(facts.paymentDate, language), currency(facts.totalPaid ?? 0), currency(facts.balance), facts.receiptNumber || 'उपलब्ध छैन'],
        }
      case 'upcoming_reminder':
        return {
          text: `नमस्ते ${facts.personName}, ${facts.description} का लागि ${currency(facts.balance)} बाँकी रहेको विनम्र सम्झना। मूल कारोबार रकम ${currency(facts.transactionAmount)} थियो र तिर्नुपर्ने मिति ${due} हो।\n\nBy LEN_DEN Money Manager`,
          parameters: [facts.personName, facts.description, currency(facts.balance), currency(facts.transactionAmount), due],
        }
      case 'overdue_reminder':
        return {
          text: `नमस्ते ${facts.personName}, ${facts.description} का लागि ${currency(facts.balance)} रकम ${facts.overdueDays ?? 0} दिनदेखि बाँकी छ। मूल तिर्नुपर्ने मिति ${due} थियो।\n\nBy LEN_DEN Money Manager`,
          parameters: [facts.personName, facts.description, currency(facts.balance), due, String(facts.overdueDays ?? 0)],
        }
    }
  }
  switch (type) {
    case 'money_lent':
    case 'money_borrowed':
      return {
        text: `Hello ${facts.personName}, ${currency(facts.transactionAmount)} is recorded for ${facts.description} on ${formattedDate(facts.transactionDate, language)}. Due date: ${due}. Outstanding balance: ${currency(facts.balance)}.\n\nBy LEN_DEN Money Manager`,
        parameters: [facts.personName, currency(facts.transactionAmount), facts.description, formattedDate(facts.transactionDate, language), due, currency(facts.balance)],
      }
    case 'payment_received':
    case 'payment_paid':
      return {
        text: `Hello ${facts.personName}, ${currency(facts.paymentAmount ?? 0)} was ${type === 'payment_received' ? 'received' : 'paid'} on ${formattedDate(facts.paymentDate, language)}. Total paid: ${currency(facts.totalPaid ?? 0)}. Remaining balance: ${currency(facts.balance)}. Receipt: ${facts.receiptNumber || 'not available'}.\n\nBy LEN_DEN Money Manager`,
        parameters: [facts.personName, currency(facts.paymentAmount ?? 0), formattedDate(facts.paymentDate, language), currency(facts.totalPaid ?? 0), currency(facts.balance), facts.receiptNumber || 'not available'],
      }
    case 'upcoming_reminder':
      return {
        text: `Hello ${facts.personName}, a polite reminder that ${currency(facts.balance)} remains outstanding for ${facts.description}. Original amount: ${currency(facts.transactionAmount)}. Due date: ${due}.\n\nBy LEN_DEN Money Manager`,
        parameters: [facts.personName, facts.description, currency(facts.balance), currency(facts.transactionAmount), due],
      }
    case 'overdue_reminder':
      return {
        text: `Hello ${facts.personName}, ${currency(facts.balance)} remains outstanding for ${facts.description}, overdue by ${facts.overdueDays ?? 0} days. Original due date: ${due}.\n\nBy LEN_DEN Money Manager`,
        parameters: [facts.personName, facts.description, currency(facts.balance), due, String(facts.overdueDays ?? 0)],
      }
  }
}

function templateConfig(type: MessageType, language: MessageLanguage) {
  const key = `WHATSAPP_TEMPLATE_${type.toUpperCase()}_${language.toUpperCase()}`
  return Deno.env.get(key)?.trim() ?? ''
}

export function listConfiguredLanguages() {
  return (['en', 'ne'] as const).filter((language) => (
    (['money_lent', 'money_borrowed', 'payment_received', 'payment_paid', 'upcoming_reminder', 'overdue_reminder'] as const)
      .every((type) => Boolean(templateConfig(type, language)))
  ))
}

export async function sendTemplateMessage(
  adminClient: SupabaseClient,
  userId: string,
  input: {
    type: MessageType
    personId: string
    transactionId: string
    paymentId?: string | null
    reminderId?: string | null
    language: MessageLanguage
    idempotencyKey: string
  },
) {
  const accessToken = Deno.env.get('WHATSAPP_ACCESS_TOKEN')
  const phoneNumberId = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID')
  const apiVersion = Deno.env.get('WHATSAPP_GRAPH_API_VERSION')
  const templateName = templateConfig(input.type, input.language)
  if (!accessToken || !phoneNumberId || !apiVersion || !templateName) {
    throw new Error('Official WhatsApp is not configured for this message language and type. Use manual WhatsApp or configure the approved template.')
  }
  if (!/^[0-9]+$/.test(phoneNumberId) || !/^v\d+\.\d+$/.test(apiVersion) || !/^[a-zA-Z0-9_]+$/.test(templateName)) {
    throw new Error('WhatsApp Business configuration is invalid.')
  }

  const { data: person, error: personError } = await adminClient
    .from('people').select('id, full_name, phone').eq('id', input.personId).eq('user_id', userId).maybeSingle()
  if (personError) throw personError
  if (!person) throw new Error('This person could not be found in your account.')
  const phone = normalizePhone(person.phone)
  if (!phone) throw new Error('The saved phone number is not a valid international or Nepal mobile number.')

  const { data: preference, error: preferenceError } = await adminClient
    .from('person_reminder_preferences')
    .select('whatsapp_opted_out, automatic_reminders_enabled')
    .eq('user_id', userId)
    .eq('person_id', input.personId)
    .maybeSingle()
  if (preferenceError) throw preferenceError
  if (preference?.whatsapp_opted_out) throw new Error('This person has opted out of WhatsApp messages.')
  if (input.reminderId && preference?.automatic_reminders_enabled !== true) {
    throw new Error('Automatic reminders are not enabled for this person.')
  }

  const { data: transaction, error: transactionError } = await adminClient
    .from('transactions')
    .select('id, person_id, transaction_type, amount, description, transaction_date, due_date')
    .eq('id', input.transactionId)
    .eq('person_id', input.personId)
    .eq('user_id', userId)
    .maybeSingle()
  if (transactionError) throw transactionError
  if (!transaction) throw new Error('This transaction could not be found for the selected person.')

  const payments = await listTransactionPayments(adminClient, userId, transaction.id)
  const totalPaid = payments.reduce((sum, payment) => sum + Number(payment.payment_amount), 0)
  const balance = Math.max(0, Number(transaction.amount) - totalPaid)
  if (['upcoming_reminder', 'overdue_reminder'].includes(input.type) && balance <= 0) {
    throw new Error('This transaction is complete. A reminder will not be sent.')
  }
  if (input.type === 'money_lent' && transaction.transaction_type !== 'lent') throw new Error('This message type does not match the transaction.')
  if (input.type === 'money_borrowed' && transaction.transaction_type !== 'borrowed') throw new Error('This message type does not match the transaction.')
  if (input.type === 'payment_received' && transaction.transaction_type !== 'lent') throw new Error('This message type does not match the transaction.')
  if (input.type === 'payment_paid' && transaction.transaction_type !== 'borrowed') throw new Error('This message type does not match the transaction.')

  let payment = null
  if (input.paymentId) {
    payment = payments.find((item) => item.id === input.paymentId) ?? null
    if (!payment) throw new Error('This payment could not be found for the selected transaction.')
  } else if (['payment_received', 'payment_paid'].includes(input.type)) {
    throw new Error('Choose a saved payment before sending a payment notification.')
  }
  const overdueDays = transaction.due_date
    ? Math.max(0, Math.floor((Date.now() - new Date(`${transaction.due_date}T00:00:00Z`).getTime()) / 86_400_000))
    : 0
  const content = createMessage(input.type, {
    personName: person.full_name,
    transactionType: transaction.transaction_type,
    transactionAmount: Number(transaction.amount),
    description: transaction.description,
    transactionDate: transaction.transaction_date,
    dueDate: transaction.due_date,
    balance,
    paymentAmount: payment ? Number(payment.payment_amount) : undefined,
    paymentDate: payment?.payment_date,
    totalPaid,
    receiptNumber: payment?.receipt_number || payment?.reference_number,
    overdueDays,
  }, input.language)
  let reminderAttemptCount = 0
  if (input.reminderId) {
    const [reminderResult, transactionPreferenceResult] = await Promise.all([
      adminClient
        .from('reminders')
        .select('attempt_count, status, channel, person_id, transaction_id')
        .eq('id', input.reminderId)
        .eq('user_id', userId)
        .maybeSingle(),
      adminClient
        .from('transaction_reminder_preferences')
        .select('automatic_reminders_enabled')
        .eq('transaction_id', input.transactionId)
        .eq('user_id', userId)
        .maybeSingle(),
    ])
    if (reminderResult.error) throw reminderResult.error
    if (transactionPreferenceResult.error) throw transactionPreferenceResult.error
    const reminder = reminderResult.data
    if (!reminder || reminder.status !== 'processing' || reminder.channel !== 'whatsapp'
      || reminder.person_id !== input.personId || reminder.transaction_id !== input.transactionId) {
      throw new Error('This reminder is not available for official WhatsApp delivery.')
    }
    if (transactionPreferenceResult.data?.automatic_reminders_enabled !== true) {
      throw new Error('Automatic reminders are not enabled for this transaction.')
    }
    reminderAttemptCount = reminder.attempt_count
  }

  const { data: savedMessage, error: insertError } = await adminClient
    .from('message_history')
    .insert({
      user_id: userId,
      person_id: person.id,
      transaction_id: transaction.id,
      payment_id: payment?.id ?? null,
      reminder_id: input.reminderId ?? null,
      message_type: input.type,
      message_content: content.text,
      recipient_phone: phone,
      delivery_status: 'queued',
      attempt_count: 1,
      idempotency_key: input.idempotencyKey,
    })
    .select('id')
    .single()
  if (insertError?.code === '23505') {
    const { data: prior, error: priorError } = await adminClient
      .from('message_history')
      .select('id, delivery_status, api_message_id')
      .eq('user_id', userId)
      .eq('idempotency_key', input.idempotencyKey)
      .maybeSingle()
    if (priorError) throw priorError
    if (prior) return prior
  }
  if (insertError) throw insertError

  let apiMessageId: string
  try {
    const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: phone,
        type: 'template',
        template: {
          name: templateName,
          language: { code: input.language },
          components: [{
            type: 'body',
            parameters: content.parameters.map((text) => ({ type: 'text', text: text.slice(0, 1024) })),
          }],
        },
      }),
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) {
      const providerMessage = typeof result?.error?.message === 'string' ? result.error.message.slice(0, 400) : `HTTP ${response.status}`
      throw new Error(`WhatsApp rejected the message: ${providerMessage}`)
    }
    const returnedId = result?.messages?.[0]?.id
    if (typeof returnedId !== 'string') throw new Error('WhatsApp accepted the request without returning a message ID.')
    apiMessageId = returnedId
  } catch (sendError) {
    const reason = sendError instanceof Error ? sendError.message.slice(0, 500) : 'WhatsApp request failed.'
    const { error: historyError } = await adminClient
      .from('message_history')
      .update({ delivery_status: 'failed', failure_reason: reason })
      .eq('id', savedMessage.id)
    if (historyError) throw new Error('WhatsApp sending failed and its message history could not be updated.')
    if (input.reminderId) {
      const { error: reminderError } = await adminClient.from('reminders').update({
        status: 'failed',
        delivery_status: 'failed',
        last_attempt_at: new Date().toISOString(),
        attempt_count: reminderAttemptCount,
        last_error: reason,
      }).eq('id', input.reminderId).eq('user_id', userId)
      if (reminderError) throw new Error('WhatsApp sending failed and the reminder status could not be updated.')
    }
    throw sendError
  }

  const { error: updateError } = await adminClient
    .from('message_history')
    .update({ delivery_status: 'sent', api_message_id: apiMessageId, sent_at: new Date().toISOString() })
    .eq('id', savedMessage.id)
  if (updateError) throw new Error('WhatsApp accepted the message, but message history could not be updated.')
  if (input.reminderId) {
    const { error: reminderError } = await adminClient.from('reminders').update({
      status: 'sent',
      delivery_status: 'sent',
      sent_at: new Date().toISOString(),
      last_attempt_at: new Date().toISOString(),
      attempt_count: reminderAttemptCount,
      last_error: null,
    }).eq('id', input.reminderId).eq('user_id', userId)
    if (reminderError) throw new Error('WhatsApp accepted the message, but the reminder status could not be updated.')
  }
  return { id: savedMessage.id, delivery_status: 'sent', api_message_id: apiMessageId }
}
