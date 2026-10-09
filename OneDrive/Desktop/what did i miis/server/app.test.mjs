import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from './app.mjs'

const servers = []
const start = async (options) => {
  const app = createApp(options)
  const server = app.listen(0, '127.0.0.1')
  servers.push(server)
  await new Promise((resolve) => server.once('listening', resolve))
  return `http://127.0.0.1:${server.address().port}`
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))))
})

describe('summary API', () => {
  it('reports Gemini configuration without exposing a key', async () => {
    const base = await start({ apiKey: 'server-only-secret', model: 'gemini-3.1-flash-lite' })
    const response = await fetch(`${base}/api/status`)
    const body = await response.json()
    expect(body).toEqual({ geminiEnabled: true, model: 'gemini-3.1-flash-lite' })
    expect(JSON.stringify(body)).not.toContain('server-only-secret')
  })

  it('rejects remote requests when no key is configured', async () => {
    const base = await start({ apiKey: '' })
    const response = await fetch(`${base}/api/summarize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ id: 'm1', text: 'hello' }] }),
    })
    expect(response.status).toBe(503)
    expect((await response.json()).error).toContain('Local analysis still works')
  })

  it('forwards only the selected message payload and returns the summary', async () => {
    const expected = { overview: { text: 'One update', source_message_ids: ['m1'] } }
    let received
    const base = await start({
      apiKey: 'configured',
      summarize: async (payload) => {
        received = payload
        return expected
      },
    })
    const message = { id: 'm1', sender: 'Asha', timestamp: 'Today', source: 'Team', text: 'Bring the draft.' }
    const response = await fetch(`${base}/api/summarize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [message], detail: 'concise' }),
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(expected)
    expect(received.messages).toEqual([message])
    expect(received.detail).toBe('concise')
    expect(received.signal).toBeInstanceOf(AbortSignal)
  })

  it('returns safe provider errors without leaking exception details', async () => {
    const base = await start({
      apiKey: 'configured',
      summarize: async () => { throw new Error('private request contents and secret') },
    })
    const response = await fetch(`${base}/api/summarize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ id: 'm1', text: 'hello' }] }),
    })
    const body = await response.text()
    expect(response.status).toBe(502)
    expect(body).toContain('local results are unchanged')
    expect(body).not.toContain('private request contents')
    expect(body).not.toContain('secret')
  })
})
