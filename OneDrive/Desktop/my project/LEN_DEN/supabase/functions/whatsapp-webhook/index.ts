import { createSupabaseClients, jsonResponse } from '../_shared/whatsapp.ts'

function bytesMatch(left: Uint8Array, right: Uint8Array) {
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index]
  return difference === 0
}

async function verifySignature(body: string, header: string | null, secret: string) {
  if (!header?.startsWith('sha256=') || !/^[0-9a-f]{64}$/i.test(header.slice(7))) return false
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signed = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))
  const supplied = header.slice(7).match(/.{2}/g)?.map((part) => Number.parseInt(part, 16))
  if (!supplied) return false
  return bytesMatch(signed, new Uint8Array(supplied))
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  if (request.method === 'GET') {
    const url = new URL(request.url)
    const mode = url.searchParams.get('hub.mode')
    const token = url.searchParams.get('hub.verify_token')
    const challenge = url.searchParams.get('hub.challenge')
    const verifyToken = Deno.env.get('WHATSAPP_WEBHOOK_VERIFY_TOKEN')
    if (mode === 'subscribe' && verifyToken && token === verifyToken && challenge) {
      return new Response(challenge, { status: 200, headers: { ...corsHeaders, 'Content-Type': 'text/plain' } })
    }
    return jsonResponse({ error: 'Webhook verification failed.' }, 403)
  }

  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405)
  const appSecret = Deno.env.get('WHATSAPP_APP_SECRET')
  if (!appSecret) return jsonResponse({ error: 'Webhook signature verification is not configured.' }, 503)
  const rawBody = await request.text()
  if (!(await verifySignature(rawBody, request.headers.get('x-hub-signature-256'), appSecret))) {
    return jsonResponse({ error: 'Webhook signature is invalid.' }, 401)
  }

  try {
    const payload = JSON.parse(rawBody)
    if (payload?.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) {
      return jsonResponse({ error: 'Unexpected WhatsApp webhook payload.' }, 400)
    }
    const { adminClient } = createSupabaseClients()
    let processed = 0
    for (const entry of payload.entry) {
      if (!Array.isArray(entry?.changes)) continue
      for (const change of entry.changes) {
        const statuses = change?.value?.statuses
        if (!Array.isArray(statuses)) continue
        for (const status of statuses) {
          if (!status || typeof status.id !== 'string' || !status.id
            || typeof status.status !== 'string'
            || typeof status.timestamp !== 'string'
            || !/^\d+$/.test(status.timestamp)) continue
          const mapped: 'read' | 'delivered' | 'sent' | 'failed' | null = status.status === 'read'
            ? 'read'
            : status.status === 'delivered'
              ? 'delivered'
              : status.status === 'sent'
                ? 'sent'
                : status.status === 'failed'
                  ? 'failed'
                  : null
          if (!mapped) continue
          const eventKey = `${status.id}:${mapped}:${status.timestamp}`
          const { error: insertError } = await adminClient
            .from('whatsapp_webhook_events')
            .insert({
              event_key: eventKey,
              api_message_id: status.id,
              delivery_status: mapped,
              event_payload: status,
            })
          if (insertError?.code === '23505') {
            const { data: existingEvent, error: existingError } = await adminClient
              .from('whatsapp_webhook_events')
              .select('processed')
              .eq('event_key', eventKey)
              .single()
            if (existingError) throw existingError
            if (existingEvent.processed) continue
          }
          if (insertError && insertError.code !== '23505') throw insertError

          const timestamp = new Date(Number(status.timestamp) * 1000).toISOString()
          const failureReason = mapped === 'failed'
            ? (Array.isArray(status.errors)
              ? status.errors.map((item: unknown) => {
                if (!item || typeof item !== 'object') return 'Delivery failed'
                const errorItem = item as Record<string, unknown>
                if (typeof errorItem.title === 'string') return errorItem.title
                if (typeof errorItem.message === 'string') return errorItem.message
                return 'Delivery failed'
              }).join('; ').slice(0, 500)
              : 'WhatsApp delivery failed.')
            : null
          const { data: message, error: messageError } = await adminClient
            .from('message_history')
            .select('id, user_id, reminder_id, delivery_status')
            .eq('api_message_id', status.id)
            .maybeSingle()
          if (messageError) throw messageError
          if (!message) {
            return jsonResponse({ error: 'The message record is not available yet; retry this webhook event.' }, 503)
          }

          const statusRank: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3 }
          const currentStatus = message.delivery_status
          const staleStatus = mapped === 'failed'
            ? currentStatus === 'delivered' || currentStatus === 'read'
            : currentStatus === 'failed' || (statusRank[currentStatus] ?? 0) > statusRank[mapped]
          if (staleStatus) {
            const { error: processedError } = await adminClient
              .from('whatsapp_webhook_events')
              .update({ processed: true })
              .eq('event_key', eventKey)
            if (processedError) throw processedError
            continue
          }

          const update: Record<string, unknown> = {
            delivery_status: mapped,
            failure_reason: failureReason,
          }
          if (mapped === 'sent') update.sent_at = timestamp
          if (mapped === 'delivered') update.delivered_at = timestamp
          if (mapped === 'read') update.read_at = timestamp
          const { error: updateError } = await adminClient.from('message_history').update(update).eq('id', message.id)
          if (updateError) throw updateError
          if (mapped === 'failed' && message.reminder_id) {
            const { data: reminder, error: reminderQueryError } = await adminClient
              .from('reminders')
              .select('attempt_count')
              .eq('id', message.reminder_id)
              .eq('user_id', message.user_id)
              .maybeSingle()
            if (reminderQueryError) throw reminderQueryError
            const retryAllowed = Boolean(reminder && reminder.attempt_count < 5)
            const { error: reminderError } = await adminClient
              .from('reminders')
              .update({
                status: retryAllowed ? 'pending' : 'failed',
                delivery_status: 'failed',
                scheduled_at: new Date(Date.now() + Math.min(60, 2 ** (reminder?.attempt_count ?? 5)) * 60_000).toISOString(),
                last_error: failureReason,
                last_attempt_at: timestamp,
              })
              .eq('id', message.reminder_id)
              .eq('user_id', message.user_id)
            if (reminderError) throw reminderError
          } else if (message.reminder_id) {
            const { error: reminderError } = await adminClient
              .from('reminders')
              .update({ status: 'sent', delivery_status: mapped, last_error: null })
              .eq('id', message.reminder_id)
              .eq('user_id', message.user_id)
            if (reminderError) throw reminderError
          }
          const { error: processedError } = await adminClient
            .from('whatsapp_webhook_events')
            .update({ processed: true })
            .eq('event_key', eventKey)
          if (processedError) throw processedError
          processed += 1
        }
      }
    }
    return jsonResponse({ received: true, processed })
  } catch (error) {
    if (error instanceof SyntaxError) return jsonResponse({ error: 'The WhatsApp webhook payload is not valid JSON.' }, 400)
    console.error('WhatsApp webhook processing failed.')
    return jsonResponse({ error: 'The WhatsApp webhook payload could not be processed.' }, 500)
  }
})

const corsHeaders = {
  'Access-Control-Allow-Origin': Deno.env.get('APP_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-hub-signature-256',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}
