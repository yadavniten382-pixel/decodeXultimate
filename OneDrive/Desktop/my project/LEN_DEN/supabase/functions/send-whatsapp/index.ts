import {
  createSupabaseClients,
  jsonResponse,
  listConfiguredLanguages,
  sendTemplateMessage,
} from '../_shared/whatsapp.ts'

type RequestBody = {
  action?: string
  user_id?: string
  message_type?: 'money_lent' | 'money_borrowed' | 'payment_received' | 'payment_paid' | 'upcoming_reminder' | 'overdue_reminder'
  person_id?: string
  transaction_id?: string
  payment_id?: string | null
  reminder_id?: string | null
  language?: 'en' | 'ne'
  idempotency_key?: string
}
const MESSAGE_TYPES = new Set([
  'money_lent', 'money_borrowed', 'payment_received', 'payment_paid',
  'upcoming_reminder', 'overdue_reminder',
])

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: { ...corsHeaders } })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405)

  try {
    const { userClient, adminClient } = createSupabaseClients()
    const body = await request.json() as RequestBody
    const cronSecret = Deno.env.get('REMINDER_CRON_SECRET')
    const internalCron = Boolean(cronSecret && request.headers.get('x-reminder-cron-secret') === cronSecret)
    let userId = ''

    if (internalCron) {
      userId = body.user_id ?? ''
      if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(userId)) return jsonResponse({ error: 'The internal reminder request is invalid.' }, 400)
    } else {
      const authorization = request.headers.get('Authorization') ?? ''
      const token = authorization.replace(/^Bearer\s+/i, '')
      if (!token || token === authorization) return jsonResponse({ error: 'Sign in to send a WhatsApp message.' }, 401)
      const { data: { user }, error } = await userClient.auth.getUser(token)
      if (error || !user) return jsonResponse({ error: 'Your sign-in session is invalid or expired.' }, 401)
      userId = user.id
    }

    if (body.action === 'configuration') {
      const languages = listConfiguredLanguages()
      return jsonResponse({
        configured: Boolean(
          Deno.env.get('WHATSAPP_ACCESS_TOKEN')
          && Deno.env.get('WHATSAPP_PHONE_NUMBER_ID')
          && Deno.env.get('WHATSAPP_GRAPH_API_VERSION')
          && languages.length,
        ),
        template_languages: languages,
        delivery_webhook_configured: Boolean(Deno.env.get('WHATSAPP_APP_SECRET') && Deno.env.get('WHATSAPP_WEBHOOK_VERIFY_TOKEN')),
        scheduler_configured: Boolean(Deno.env.get('REMINDER_CRON_SECRET')),
      })
    }

    if (body.action !== 'send') return jsonResponse({ error: 'Choose a supported WhatsApp action.' }, 400)
    if (
      !body.person_id ||
      !body.transaction_id ||
      !body.message_type ||
      !MESSAGE_TYPES.has(body.message_type) ||
      !['en', 'ne'].includes(body.language ?? '') ||
      !body.idempotency_key ||
      !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(body.idempotency_key)
    ) return jsonResponse({ error: 'The WhatsApp message request is incomplete.' }, 400)

    if (body.reminder_id) {
      const { data: reminder, error } = await adminClient
        .from('reminders')
        .select('id, user_id, person_id, transaction_id, status, channel, attempt_count')
        .eq('id', body.reminder_id)
        .eq('user_id', userId)
        .maybeSingle()
      if (error) throw error
      if (!reminder || reminder.person_id !== body.person_id || reminder.transaction_id !== body.transaction_id) {
        return jsonResponse({ error: 'This reminder could not be found in your account.' }, 404)
      }
      if (!internalCron && !['pending', 'failed'].includes(reminder.status)) {
        return jsonResponse({ error: 'Only pending or failed reminders can be sent.' }, 409)
      }
      if (reminder.channel !== 'whatsapp') return jsonResponse({ error: 'This reminder is configured for manual WhatsApp.' }, 409)
      if (!internalCron) {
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
          .eq('user_id', userId)
          .eq('status', reminder.status)
          .select('id')
          .maybeSingle()
        if (claimError) throw claimError
        if (!claimed) return jsonResponse({ error: 'This reminder is already being processed or is no longer pending.' }, 409)
      }
    }

    try {
      const result = await sendTemplateMessage(adminClient, userId, {
        type: body.message_type,
        personId: body.person_id,
        transactionId: body.transaction_id,
        paymentId: body.payment_id,
        reminderId: body.reminder_id,
        language: body.language!,
        idempotencyKey: body.idempotency_key,
      })
      return jsonResponse(result)
    } catch (sendError) {
      if (body.reminder_id) {
        const { data: reminder } = await adminClient
          .from('reminders')
          .select('attempt_count')
          .eq('id', body.reminder_id)
          .eq('user_id', userId)
          .maybeSingle()
        if (reminder) {
          const exhausted = reminder.attempt_count >= 5
          await adminClient.from('reminders').update({
            status: exhausted ? 'failed' : 'pending',
            delivery_status: 'failed',
            scheduled_at: exhausted ? new Date().toISOString() : new Date(Date.now() + Math.min(60, 2 ** reminder.attempt_count) * 60_000).toISOString(),
            last_error: sendError instanceof Error ? sendError.message.slice(0, 500) : 'WhatsApp send failed.',
          }).eq('id', body.reminder_id).eq('user_id', userId)
        }
      }
      throw sendError
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not send this WhatsApp message.'
    return jsonResponse({ error: message }, 400)
  }
})

const corsHeaders = {
  'Access-Control-Allow-Origin': Deno.env.get('APP_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-reminder-cron-secret',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}
