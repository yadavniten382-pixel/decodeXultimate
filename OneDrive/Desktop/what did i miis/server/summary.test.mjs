import { describe, expect, it, vi } from 'vitest'
import {
  chunkMessages,
  createGeminiSummarizer,
  validateGeneratedSummary,
  validateMessages,
} from './summary.mjs'

const message = {
  id: 'm1',
  source: 'team.txt',
  sender: 'Asha',
  timestamp: 'Today 09:00',
  text: 'Asha: Please submit the report by Friday.',
}

const summaryFor = (id = 'm1') => ({
  overview: { text: 'A report is requested by Friday.', source_message_ids: [id] },
  main_topic: { text: 'Report submission.', source_message_ids: [id] },
  key_points: [],
  important_messages: [],
  tasks: [],
  events: [],
  decisions: [],
  changes: [],
  unanswered_questions: [],
  uncertainties: [],
  briefing: [],
})

describe('Gemini evidence validation and chunking', () => {
  it('rejects malformed message payloads and preserves only bounded metadata', () => {
    expect(() => validateMessages([])).toThrow('Choose a conversation')
    expect(() => validateMessages([{ ...message, text: 'x'.repeat(10_001) }])).toThrow('too long')
    expect(validateMessages([message])).toEqual([message])
  })

  it('splits large conversations into chronological bounded chunks', () => {
    const messages = Array.from({ length: 75 }, (_, index) => ({
      ...message,
      id: `m${index}`,
      text: `Message ${index}: ${'x'.repeat(1200)}`,
    }))
    const chunks = chunkMessages(messages)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.flat().map((item) => item.id)).toEqual(messages.map((item) => item.id))
  })

  it('rejects nonexistent source IDs and clears dates unsupported by cited text', () => {
    const generated = summaryFor()
    generated.key_points = [{ text: 'Unsupported citation', source_message_ids: ['invented'] }]
    generated.tasks = [{
      description: 'Submit the report',
      assigned_to: 'Asha',
      due_date: 'November 14, 2030',
      status: 'Pending',
      priority: 'High',
      priority_reason: 'Explicit deadline',
      source_message_ids: ['m1'],
    }]
    const result = validateGeneratedSummary(generated, [message])
    expect(result.summary.key_points).toEqual([])
    expect(result.summary.tasks[0].due_date).toBe('')
    expect(result.summary.tasks[0].status).toBe('Uncertain')
    expect(result.rejectedFindings).toBeGreaterThan(0)
  })

  it('uses the configured model, JSON schema, and only supplied messages', async () => {
    const generateContent = vi.fn(async ({ contents, config }) => {
      const request = JSON.parse(contents)
      expect(request.messages).toEqual([message])
      expect(config.responseMimeType).toBe('application/json')
      expect(config.responseJsonSchema.type).toBe('object')
      return { text: JSON.stringify(summaryFor()) }
    })
    const summarize = createGeminiSummarizer({
      apiKey: 'test-key',
      model: 'gemini-3.1-flash-lite',
      client: { models: { generateContent } },
    })
    const result = await summarize({ messages: [message], detail: 'concise' })
    expect(result.model).toBe('gemini-3.1-flash-lite')
    expect(result.partial).toBe(false)
    expect(result.overview.source_message_ids).toEqual(['m1'])
    expect(generateContent).toHaveBeenCalledTimes(1)
  })

  it('synthesizes summaries from chronological chunks without resending raw messages', async () => {
    const received = []
    const generateContent = vi.fn(async ({ contents }) => {
      const request = JSON.parse(contents)
      received.push(request)
      if (request.chunk_summaries) return { text: JSON.stringify(summaryFor('m0')) }
      return { text: JSON.stringify(summaryFor(request.messages[0].id)) }
    })
    const summarize = createGeminiSummarizer({
      apiKey: 'test-key',
      client: { models: { generateContent } },
    })
    const manyMessages = Array.from({ length: 40 }, (_, index) => ({
      ...message,
      id: `m${index}`,
      text: `${index} ${'x'.repeat(1100)}`,
    }))
    const result = await summarize({ messages: manyMessages, detail: 'detailed' })
    expect(result.partial).toBe(false)
    expect(result.chunksTotal).toBeGreaterThan(1)
    expect(received).toHaveLength(result.chunksTotal + 1)
    expect(received.at(-1)).toHaveProperty('chunk_summaries')
    expect(received.at(-1)).not.toHaveProperty('messages')
  })

  it('reports partial chunk failures and refuses unconfigured remote analysis', async () => {
    let call = 0
    const generateContent = vi.fn(async ({ contents }) => {
      call += 1
      if (call > 1) throw new Error('provider internals should not be exposed')
      const first = JSON.parse(contents).messages[0]
      return { text: JSON.stringify(summaryFor(first.id)) }
    })
    const summarize = createGeminiSummarizer({
      apiKey: 'test-key',
      client: { models: { generateContent } },
    })
    const manyMessages = Array.from({ length: 40 }, (_, index) => ({
      ...message,
      id: `m${index}`,
      text: `${index} ${'x'.repeat(1100)}`,
    }))
    const result = await summarize({ messages: manyMessages })
    expect(result.partial).toBe(true)
    expect(result.chunksProcessed).toBe(1)
    expect(result.warnings.join(' ')).not.toContain('provider internals')
    await expect(createGeminiSummarizer({})({ messages: [message] })).rejects.toMatchObject({ status: 503 })
  })

  it('reports an unavailable model without exposing provider details', async () => {
    const summarize = createGeminiSummarizer({
      apiKey: 'test-key',
      client: {
        models: {
          generateContent: vi.fn(async () => {
            throw Object.assign(new Error('models/gemini-2.5-flash is not found'), { status: 404 })
          }),
        },
      },
    })
    await expect(summarize({ messages: [message] })).rejects.toMatchObject({
      status: 502,
      message: expect.stringContaining('configured Gemini model was not found'),
    })
  })

  it('does not assume every provider 404 means a model is missing', async () => {
    const summarize = createGeminiSummarizer({
      apiKey: 'test-key',
      client: {
        models: {
          generateContent: vi.fn(async () => {
            throw Object.assign(new Error('provider resource unavailable'), { status: 404 })
          }),
        },
      },
    })
    await expect(summarize({ messages: [message] })).rejects.toMatchObject({
      status: 502,
      message: expect.stringContaining('Gemini returned HTTP 404'),
    })
  })
})
