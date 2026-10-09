import { describe, expect, it } from 'vitest'
import { analyzeMessages } from './analysis'
import { answerLocally, applyFeedbackRules, exportFindingsCsv } from './localLearning'

const messages = [
  { id: 'm1', source: 'chat.txt', sender: 'Sam', timestamp: '10/09/26, 8:00 AM', text: 'Please submit the report by Friday.' },
  { id: 'm2', source: 'chat.txt', sender: 'Lee', timestamp: '10/09/26, 8:01 AM', text: 'The meeting was moved to Monday.' },
]
const findings = analyzeMessages(messages)

describe('local summaries, learning, and reports', () => {
  it('answers different question intents from matching message evidence', () => {
    const deadlines = answerLocally('Which deadlines were mentioned?', messages, findings)
    const changes = answerLocally('What meetings changed?', messages, findings)

    expect(deadlines.items.some((item) => item.messageId === 'm1')).toBe(true)
    expect(changes.items.some((item) => item.messageId === 'm2')).toBe(true)
    expect(answerLocally('What is the weather?', messages, findings).heading).toBe('Question not supported')
  })

  it('applies only category- and phrase-matched local preferences', () => {
    const target = findings.find((finding) => finding.messageId === 'm1' && finding.category === 'Deadline')!
    const rule = { id: 'r1', category: target.category, phrase: 'please submit the report', preference: 'useful' as const }
    const updated = applyFeedbackRules(findings, [rule])

    expect(updated.find((finding) => finding.id === target.id)?.priority).toBe(target.priority + 8)
    expect(updated.find((finding) => finding.messageId === 'm2' && finding.category === 'Meeting')?.priority)
      .toBe(findings.find((finding) => finding.messageId === 'm2' && finding.category === 'Meeting')?.priority)
    expect(applyFeedbackRules(findings, [{ ...rule, preference: 'not-relevant' }]).some((finding) => finding.id === target.id)).toBe(false)
    const corrected = applyFeedbackRules(findings, [{
      ...rule,
      category: 'Announcement',
      originalCategory: 'Deadline',
      preference: 'correct-category',
    }]).find((finding) => finding.id === target.id)
    expect(corrected?.category).toBe('Announcement')
    expect(corrected?.userCorrection).toContain('changed from Deadline')
  })

  it('exports source IDs and exact source text', () => {
    const csv = exportFindingsCsv(findings)
    expect(csv).toContain('Message ID')
    expect(csv).toContain('m1')
    expect(csv).toContain('Please submit the report by Friday.')
  })
})
