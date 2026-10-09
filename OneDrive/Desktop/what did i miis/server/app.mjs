import express from 'express'

const WINDOW_MS = 60_000
const MAX_REQUESTS_PER_WINDOW = 5

export const createApp = ({ summarize, apiKey = '', model = 'gemini-3.1-flash-lite' } = {}) => {
  const app = express()
  const requests = new Map()
  app.disable('x-powered-by')
  app.use(express.json({ limit: '1mb', strict: true }))

  app.get('/api/status', (_request, response) => {
    response.json({ geminiEnabled: Boolean(apiKey), model })
  })

  app.post('/api/summarize', async (request, response) => {
    if (!apiKey || typeof summarize !== 'function') {
      return response.status(503).json({
        error: 'Gemini is not configured. Local analysis still works. Add the server key to .env.local and restart.',
      })
    }
    const now = Date.now()
    const address = request.ip ?? request.socket.remoteAddress ?? 'unknown'
    const recent = (requests.get(address) ?? []).filter((time) => now - time < WINDOW_MS)
    if (recent.length >= MAX_REQUESTS_PER_WINDOW) {
      requests.set(address, recent)
      return response.status(429).json({ error: 'Too many summary requests. Wait a minute before retrying.' })
    }
    recent.push(now)
    requests.set(address, recent)
    if (!Array.isArray(request.body?.messages)) {
      return response.status(400).json({ error: 'A selected conversation with messages is required.' })
    }
    const abortController = new AbortController()
    response.on('close', () => {
      if (!response.writableEnded) abortController.abort()
    })
    try {
      const result = await summarize({
        messages: request.body.messages,
        detail: request.body.detail,
        signal: abortController.signal,
      })
      return response.json(result)
    } catch (error) {
      if (Number.isInteger(error?.status) && (error.status >= 400 && error.status < 500 || error.status === 503)) {
        return response.status(error.status).json({ error: error.message })
      }
      const providerStatus = Number(error?.status ?? error?.statusCode)
      console.error('Gemini summary request failed', {
        status: Number.isInteger(providerStatus) ? providerStatus : undefined,
      })
      return response.status(502).json({
        error: typeof error?.publicMessage === 'string'
          ? error.publicMessage
          : 'Gemini analysis failed. Your local results are unchanged; retry or continue in local-only mode.',
      })
    }
  })

  app.use((error, _request, response, _next) => {
    if (error?.type === 'entity.too.large') {
      return response.status(413).json({ error: 'The summary request is too large. Select a smaller conversation.' })
    }
    if (error instanceof SyntaxError) {
      return response.status(400).json({ error: 'The summary request was not valid JSON.' })
    }
    return response.status(500).json({ error: 'The local summary service encountered an error.' })
  })

  return app
}
