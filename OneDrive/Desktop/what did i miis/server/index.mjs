import dotenv from 'dotenv'
import express from 'express'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.mjs'
import { createGeminiSummarizer, DEFAULT_MODEL } from './summary.mjs'

dotenv.config({ path: resolve(process.cwd(), '.env.local') })
dotenv.config()

const apiKey = process.env.GEMINI_API_KEY?.trim() ?? ''
const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL
const summarize = createGeminiSummarizer({ apiKey, model })
const app = createApp({ summarize, apiKey, model })
const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const builtIndex = resolve(projectRoot, 'dist', 'index.html')

if (existsSync(builtIndex)) {
  app.use(express.static(resolve(projectRoot, 'dist')))
  app.get(/.*/, (_request, response) => response.sendFile(builtIndex))
}

const port = Number(process.env.PORT) || 3001
const host = process.env.HOST || '127.0.0.1'
app.listen(port, host, () => {
  console.log(`Summary server listening on http://${host}:${port} (Gemini ${apiKey ? 'enabled' : 'disabled'})`)
})
