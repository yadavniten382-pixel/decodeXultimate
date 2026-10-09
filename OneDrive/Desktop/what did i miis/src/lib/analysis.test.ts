import { describe, expect, it } from 'vitest'
import {
  analyzeMessages,
  dedupeMessages,
  extractTasksFromFindings,
  parseWhatsAppText,
  parseWhatsAppTextDetailed,
} from './analysis'

describe('WhatsApp import and local analysis', () => {
  it('parses common export timestamps, sender, and multiline bodies', () => {
    const messages = parseWhatsAppText(
      '[12/05/24, 9:23 AM] Asha: Please bring the project draft\nbefore our review.\n12/05/24, 9:30 AM - Ben: I will.',
      'team.txt',
    )

    expect(messages).toHaveLength(2)
    expect(messages[0]).toMatchObject({
      source: 'team.txt',
      sender: 'Asha',
      timestamp: '12/05/24, 9:23 AM',
      text: 'Please bring the project draft\nbefore our review.',
    })
    expect(messages[0].id).toBeTruthy()
    expect(messages[1]).toMatchObject({ sender: 'Ben', text: 'I will.' })
    const messageById = new Map(messages.map((message) => [message.id, message]))
    const findings = analyzeMessages(messages)
    expect(findings.every((finding) => messageById.has(finding.messageId))).toBe(true)
    expect(findings.every((finding) => finding.originalMessage === messageById.get(finding.messageId)?.text)).toBe(true)
  })

  it('parses iOS timestamps, 24-hour dates, system messages, attachments, and Unicode', () => {
    const messages = parseWhatsAppText(
      '\u200e[09/10/2026, 8:30:20 AM] Asha: नमस्ते 👋\n2026-10-09, 15:34 - Messages and calls are end-to-end encrypted.\n[09/10/2026, 8:31 AM] Asha: <Media omitted>',
      'mobile.txt',
    )
    expect(messages).toHaveLength(3)
    expect(messages[0]).toMatchObject({ sender: 'Asha', text: 'नमस्ते 👋' })
    expect(messages[1]).toMatchObject({ sender: '', text: 'Messages and calls are end-to-end encrypted.' })
    expect(messages[2].text).toBe('<Media omitted>')
  })

  it('does not merge a malformed timestamp-like line into a prior message', () => {
    const result = parseWhatsAppTextDetailed(
      '09/10/26, 9:00 AM - Sam: first message\n09/10/26 at unknown time - Another: separate message\n09/10/26, 9:02 AM - Lee: last message',
      'team.txt',
    )
    expect(result.messages).toHaveLength(2)
    expect(result.messages[0].text).toBe('first message')
    expect(result.warnings.join(' ')).toContain('not be parsed')
  })

  it('retains conflicting meeting messages separately without choosing a date', () => {
    const messages = [
      { id: 'm1', source: 'chat.txt', sender: 'A', timestamp: 'Monday', text: 'The meeting is Friday at 3 PM.' },
      { id: 'm2', source: 'chat.txt', sender: 'B', timestamp: 'Tuesday', text: 'The meeting moved to Monday at 4 PM.' },
    ]
    const findings = analyzeMessages(messages)
    const meetingFindings = findings.filter((finding) => finding.category === 'Meeting')

    expect(meetingFindings.map((finding) => finding.messageId)).toEqual(['m1', 'm2'])
    expect(meetingFindings.map((finding) => finding.originalMessage)).toEqual(messages.map((message) => message.text))
  })

  it('flags ads and meeting changes, and keeps non-actionable messages informational', () => {
    const findings = analyzeMessages([
      { id: 'ad', source: 'chat.txt', sender: 'Shop', timestamp: 'Unknown time', text: 'Special discount offer, book now!' },
      { id: 'change', source: 'chat.txt', sender: 'A', timestamp: 'Unknown time', text: 'The meeting was rescheduled to Monday.' },
      { id: 'info', source: 'chat.txt', sender: 'B', timestamp: 'Unknown time', text: 'The sky is clear today.' },
    ])

    expect(findings.some((finding) => finding.messageId === 'ad' && finding.category === 'Advertisement')).toBe(true)
    expect(findings.some((finding) => finding.messageId === 'change' && finding.category === 'Schedule change')).toBe(true)
    expect(findings.some((finding) => finding.messageId === 'info' && finding.category === 'General info')).toBe(true)
  })

  it('does not turn an ambiguous deadline into a due date', () => {
    const findings = analyzeMessages([
      { id: 'm1', source: 'chat.txt', sender: 'A', timestamp: '2026-10-08, 10:00', text: 'We should discuss the deadline sometime next week.' },
    ])
    const tasks = extractTasksFromFindings(findings)

    expect(tasks.length).toBeGreaterThan(0)
    expect(tasks.every((task) => task.dueDate === undefined)).toBe(true)
  })

  it('skips messages when the same conversation is imported more than once', () => {
    const messages = parseWhatsAppText('[12/05/24, 9:23 AM] Asha: Hello', 'team.txt')

    expect(dedupeMessages(messages, messages)).toEqual([])
    expect(parseWhatsAppText('[12/05/24, 9:23 AM] Asha: Hello', 'team.txt')[0].id).toBe(messages[0].id)
    const differentFile = parseWhatsAppText('[12/05/24, 9:23 AM] Asha: Hello', 'copy.txt')
    expect(dedupeMessages(messages, differentFile)).toEqual([])
  })
})
