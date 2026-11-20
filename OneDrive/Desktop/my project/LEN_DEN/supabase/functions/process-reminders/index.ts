import {
  createMessage,
  createSupabaseClients,
  listTransactionPayments,
  jsonResponse,
  listConfiguredLanguages,
} from '../_shared/whatsapp.ts'

function localDate(timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.year}-${values.month}-${values.day}`
}

function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

function localScheduledAt(date: string, time: string, timezone: string) {
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute)
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  let guess = localAsUtc
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const parts = Object.fromEntries(format.formatToParts(new Date(guess)).map(({ type, value }) => [type, value]))
    guess += localAsUtc - Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute))
  }
  return new Date(guess).toISOString()
}

function retryAttemptDelay(attempt: number) {
  return Math.min(60, 2 ** attempt) * 60_000
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405)

  try {
    const { userClient, adminClient } = createSupabaseClients()
    const body = await request.json().catch(() => ({})) as { reminder_id?: string }
    const schedulerSecret = Deno.env.get('REMINDER_CRON_SECRET')
    const cronRequest = Boolean(schedulerSecret && request.headers.get('x-reminder-cron-secret') === schedulerSecret)
    let userId: string | null = null
    if (!cronRequest) {
      const authorization = request.headers.get('Authorization') ?? ''
      const token = authorization.replace(/^Bearer\s+/i, '')
      if (!token || token === authorization) return jsonResponse({ error: 'Sign in to retry a reminder.' }, 401)
      const { data: { user }, error } = await userClient.auth.getUser(token)
      if (error || !user) return jsonResponse({ error: 'Your sign-in session is invalid or expired.' }, 401)
      userId = user.id
    }

    if (body.reminder_id) {
      if (!userId) return jsonResponse({ error: 'Scheduler requests cannot target a single reminder.' }, 400)
      const { data: reminder, error } = await adminClient
        .from('reminders')
        .select('id, user_id, status, attempt_count, channel')
        .eq('id', body.reminder_id)
        .eq('user_id', userId)
        .maybeSingle()
      if (error) throw error
      if (!reminder || reminder.status !== 'failed' || reminder.channel !== 'whatsapp') {
        return jsonResponse({ error: 'Only failed official WhatsApp reminders can be retried.' }, 409)
      }
      if (reminder.attempt_count >= 5) return jsonResponse({ error: 'This reminder reached the retry limit.' }, 409)
      const result = await processOne(adminClient, reminder)
      return jsonResponse(result, result.ok ? 200 : 502)
    }

    if (!cronRequest) return jsonResponse({ error: 'A scheduled reminder worker is required.' }, 403)

    if (!Deno.env.get('WHATSAPP_ACCESS_TOKEN') || !Deno.env.get('WHATSAPP_PHONE_NUMBER_ID')
      || !Deno.env.get('WHATSAPP_GRAPH_API_VERSION') || listConfiguredLanguages().length === 0) {
      return jsonResponse({ configured: false, generated: 0, processed: 0, message: 'WhatsApp templates and credentials must be configured before automatic messaging can run.' })
    }

    const generated = await createRuleReminders(adminClient)
    const { data: due, error: dueError } = await adminClient
      .from('reminders')
      .select('id, user_id, status, attempt_count, channel')
      .eq('channel', 'whatsapp')
      .in('status', ['pending', 'failed'])
      .lte('scheduled_at', new Date().toISOString())
      .lt('attempt_count', 5)
      .order('scheduled_at', { ascending: true })
      .limit(50)
    if (dueError) throw dueError

    const results = []
    for (const reminder of due ?? []) {
      results.push(await processOne(adminClient, reminder))
    }
    return jsonResponse({ generated, processed: results.length, results })
  } catch {
    return jsonResponse({ error: 'The reminder processor could not complete this run.' }, 500)
  }
})

async function createRuleReminders(adminClient: ReturnType<typeof createSupabaseClients>['adminClient']) {
  const { data: rules, error } = await adminClient
    .from('reminder_rules')
    .select('id, user_id, days_from_due, reminder_time, timezone, language, channel')
    .eq('enabled', true)
    .eq('channel', 'whatsapp')
    .limit(500)
  if (error) throw error
  let created = 0

  for (const rule of rules ?? []) {
    const dueDate = addDays(localDate(rule.timezone), -rule.days_from_due)
    const { data: transactions, error: transactionError } = await adminClient
      .from('transactions')
      .select('id, user_id, person_id, transaction_type, amount, description, transaction_date, due_date')
      .eq('user_id', rule.user_id)
      .eq('due_date', dueDate)
      .limit(200)
    if (transactionError) throw transactionError

    for (const transaction of transactions ?? []) {
      const [personResult, payments, personPreferenceResult, transactionPreferenceResult] = await Promise.all([
        adminClient.from('people').select('full_name, phone').eq('id', transaction.person_id).eq('user_id', rule.user_id).maybeSingle(),
        listTransactionPayments(adminClient, rule.user_id, transaction.id),
        adminClient.from('person_reminder_preferences').select('whatsapp_opted_out, automatic_reminders_enabled').eq('person_id', transaction.person_id).eq('user_id', rule.user_id).maybeSingle(),
        adminClient.from('transaction_reminder_preferences').select('automatic_reminders_enabled').eq('transaction_id', transaction.id).eq('user_id', rule.user_id).maybeSingle(),
      ])
      if (personResult.error || personPreferenceResult.error || transactionPreferenceResult.error) {
        throw new Error('Could not load automatic reminder preferences.')
      }
      const person = personResult.data
      if (!person || !person.phone || personPreferenceResult.data?.whatsapp_opted_out
        || personPreferenceResult.data?.automatic_reminders_enabled !== true
        || transactionPreferenceResult.data?.automatic_reminders_enabled !== true) continue

      const outstanding = Number(transaction.amount) - payments.reduce((sum, payment) => sum + Number(payment.payment_amount), 0)
      if (outstanding <= 0) continue
      const reminderDate = addDays(dueDate, rule.days_from_due)
      const scheduledAt = localScheduledAt(reminderDate, rule.reminder_time, rule.timezone)
      const messageType = rule.days_from_due > 0 ? 'overdue_reminder' : 'upcoming_reminder'
      const text = createMessage(messageType, {
        personName: person.full_name,
        transactionType: transaction.transaction_type,
        transactionAmount: Number(transaction.amount),
        description: transaction.description,
        transactionDate: transaction.transaction_date,
        dueDate: transaction.due_date,
        balance: outstanding,
        overdueDays: Math.max(0, rule.days_from_due),
      }, rule.language)
      const { error: insertError } = await adminClient.from('reminders').insert({
        user_id: rule.user_id,
        person_id: transaction.person_id,
        transaction_id: transaction.id,
        reminder_date: reminderDate,
        reminder_time: rule.reminder_time,
        timezone: rule.timezone,
        scheduled_at: scheduledAt,
        channel: 'whatsapp',
        language: rule.language,
        delivery_status: 'scheduled',
        status: 'pending',
        rule_id: rule.id,
        message: text.text,
        idempotency_key: crypto.randomUUID(),
      })
      if (insertError?.code === '23505') continue
      if (insertError) throw insertError
      created += 1
    }
  }
  return created
}

async function processOne(
  adminClient: ReturnType<typeof createSupabaseClients>['adminClient'],
  reminder: { id: string; user_id: string; status: string; attempt_count: number; channel: string },
) {
  const nextStatus = reminder.status
  const { data: claimed, error: claimError } = await adminClient
    .from('reminders')
    .update({
      status: 'processing',
      delivery_status: 'queued',
      attempt_count: reminder.attempt_count + 1,
      last_attempt_at: new Date().toISOString(),
      last_error: null,
    })
    .eq('id', reminder.id)
    .eq('user_id', reminder.user_id)
    .eq('status', nextStatus)
    .select('id, user_id, person_id, transaction_id, rule_id, timezone, language')
    .maybeSingle()
  if (claimError) return { id: reminder.id, ok: false, error: 'Could not claim this reminder for sending.' }
  if (!claimed) return { id: reminder.id, ok: false, skipped: true }

  const [
    { data: transaction, error: transactionError },
    { data: preferences, error: preferenceError },
    { data: transactionPreference, error: transactionPreferenceError },
  ] = await Promise.all([
    adminClient.from('transactions').select('id, transaction_type, amount, due_date').eq('id', claimed.transaction_id).eq('user_id', claimed.user_id).maybeSingle(),
    adminClient.from('person_reminder_preferences').select('whatsapp_opted_out, automatic_reminders_enabled').eq('person_id', claimed.person_id).eq('user_id', claimed.user_id).maybeSingle(),
    adminClient.from('transaction_reminder_preferences').select('automatic_reminders_enabled').eq('transaction_id', claimed.transaction_id).eq('user_id', claimed.user_id).maybeSingle(),
  ])
  if (transactionError || preferenceError || transactionPreferenceError) return markFailure(adminClient, reminder, 'Could not verify the reminder transaction and preferences.')
  if (!transaction || preferences?.whatsapp_opted_out || preferences?.automatic_reminders_enabled !== true
    || transactionPreference?.automatic_reminders_enabled !== true) {
    await adminClient.from('reminders').update({
      status: 'cancelled',
      delivery_status: 'cancelled',
      last_error: preferences?.whatsapp_opted_out ? 'Recipient opted out of WhatsApp messages.' : 'The related transaction or person is no longer available.',
    }).eq('id', reminder.id).eq('user_id', reminder.user_id)
    return { id: reminder.id, ok: false, skipped: true }
  }
  let outstanding: number
  try {
    const paymentRows = await listTransactionPayments(adminClient, reminder.user_id, transaction.id)
    outstanding = Number(transaction.amount) - paymentRows.reduce((sum, payment) => sum + Number(payment.payment_amount), 0)
  } catch {
    return markFailure(adminClient, reminder, 'Could not recalculate the current outstanding balance.')
  }
  if (outstanding <= 0) {
    await adminClient.from('reminders').update({
      status: 'completed',
      delivery_status: 'cancelled',
      last_error: 'The transaction was paid in full before the reminder was due.',
    }).eq('id', reminder.id).eq('user_id', reminder.user_id)
    return { id: reminder.id, ok: true, skipped: true, reason: 'Transaction completed.' }
  }

  const language = claimed.language === 'ne' ? 'ne' : 'en'
  const type = transaction.due_date && transaction.due_date < localDate(claimed.timezone) ? 'overdue_reminder' : 'upcoming_reminder'
  try {
    const result = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/send-whatsapp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-reminder-cron-secret': Deno.env.get('REMINDER_CRON_SECRET') ?? '',
      },
      body: JSON.stringify({
        action: 'send',
        user_id: reminder.user_id,
        person_id: claimed.person_id,
        transaction_id: claimed.transaction_id,
        reminder_id: reminder.id,
        message_type: type,
        language,
        idempotency_key: crypto.randomUUID(),
      }),
    })
    const resultBody = await result.json().catch(() => ({}))
    if (!result.ok) return markFailure(adminClient, reminder, typeof resultBody?.error === 'string' ? resultBody.error : 'WhatsApp template send failed.')
    return { id: reminder.id, ok: true, delivery_status: resultBody.delivery_status }
  } catch {
    return markFailure(adminClient, reminder, 'The WhatsApp delivery service could not be reached.')
  }
}

async function markFailure(
  adminClient: ReturnType<typeof createSupabaseClients>['adminClient'],
  reminder: { id: string; user_id: string; attempt_count: number },
  reason: string,
) {
  const finalFailure = reminder.attempt_count + 1 >= 5
  await adminClient.from('reminders').update({
    status: finalFailure ? 'failed' : 'pending',
    delivery_status: 'failed',
    scheduled_at: finalFailure ? new Date().toISOString() : new Date(Date.now() + retryAttemptDelay(reminder.attempt_count + 1)).toISOString(),
    attempt_count: reminder.attempt_count + 1,
    last_attempt_at: new Date().toISOString(),
    last_error: reason.slice(0, 500),
  }).eq('id', reminder.id).eq('user_id', reminder.user_id)
  return { id: reminder.id, ok: false, error: reason, retry_scheduled: !finalFailure }
}

const corsHeaders = {
  'Access-Control-Allow-Origin': Deno.env.get('APP_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-reminder-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
