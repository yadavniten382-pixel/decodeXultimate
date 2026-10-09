import type { Finding, MessageCategory, ParsedMessage } from './analysis'

export type FeedbackRule = {
  id: string
  category: MessageCategory
  phrase: string
  preference: 'useful' | 'not-relevant' | 'correct-category'
  originalCategory?: MessageCategory
}

export const applyFeedbackRules = (findings: Finding[], rules: FeedbackRule[]) =>
  findings.flatMap((finding) => {
    const matched = rules.filter((rule) =>
      (rule.originalCategory ?? rule.category) === finding.category &&
      finding.originalMessage.toLowerCase().includes(rule.phrase.toLowerCase()),
    )
    if (matched.some((rule) => rule.preference === 'not-relevant')) return []
    const correction = matched.find((rule) => rule.preference === 'correct-category')
    const helpful = matched.some((rule) => rule.preference === 'useful')
    return [{
      ...finding,
      ...(correction ? {
        category: correction.category,
        userCorrection: `Category changed from ${finding.category} to ${correction.category} by you.`,
      } : {}),
      ...(helpful ? { priority: Math.min(98, finding.priority + 8) } : {}),
    }]
  })

export const answerLocally = (
  question: string,
  messages: ParsedMessage[],
  findings: Finding[],
) => {
  const normalized = question.toLowerCase()
  let selected = findings
  let heading = 'Conversation summary'

  if (/why.*(mark|important)|marked.*important/.test(normalized)) {
    selected = findings.filter((finding) => finding.category !== 'General info')
    heading = 'Why a message was marked'
  } else if (/important/.test(normalized)) {
    selected = findings.filter((finding) => finding.priority >= 70)
    heading = 'Most important messages'
  } else if (/deadline|due|submit|task|finish|today|overdue/.test(normalized)) {
    selected = findings.filter((finding) => ['Urgent', 'Deadline', 'Task'].includes(finding.category))
    heading = 'Tasks and deadlines'
  } else if (/meeting|appointment|schedule|time|changed|reschedul/.test(normalized)) {
    selected = findings.filter((finding) => ['Meeting', 'Schedule change'].includes(finding.category))
    heading = 'Meetings and schedule changes'
  } else if (/question|reply|response|answer/.test(normalized)) {
    selected = findings.filter((finding) => finding.category === 'Needs reply')
    heading = 'Questions that may need a reply'
  } else if (/ad|advert|spam|promot/.test(normalized)) {
    selected = findings.filter((finding) => finding.category === 'Advertisement' || finding.category === 'Spam')
    heading = 'Likely advertisements and spam'
  } else if (/changed|what changed|since last|new message|new import/.test(normalized)) {
    selected = findings.filter((finding) => finding.category === 'Schedule change')
    heading = 'Recent changes'
  } else if (/uncertain|unclear|review|not enough information/.test(normalized)) {
    selected = findings.filter((finding) => finding.category === 'Needs review' || finding.confidence < 0.75)
    heading = 'Information needing review'
  } else if (/summary|summari|summariz|conversation|what happened|what did i miss|what have i missed/.test(normalized)) {
    selected = findings.filter((finding) => finding.category !== 'General info')
  } else if (!/important|message|announcement|decision|marked/.test(normalized)) {
    return {
      heading: 'Question not supported',
      items: [],
      note: 'This local question pattern is not supported yet. Try asking about deadlines, tasks, meetings, replies, promotions, changes, or a conversation summary.',
    }
  }

  if (selected.length === 0) {
    return {
      heading,
      items: [],
      note: messages.length
        ? 'No matching evidence was found in the imported messages.'
        : 'Import a conversation or enable the clearly labelled fictional demo data.',
    }
  }

  return {
    heading,
    items: selected.slice(0, 8),
    note: 'This local summary is based only on the source messages shown below. Uncertain classifications are marked for review.',
  }
}

export const exportFindingsCsv = (findings: Finding[]) => {
  const quote = (value: string) => `"${value.replace(/"/g, '""')}"`
  const rows = [
    ['Category', 'Title', 'Source', 'Sender', 'Timestamp', 'Message ID', 'Original message'],
    ...findings.map((finding) => [
      finding.category,
      finding.title,
      finding.source,
      finding.sender,
      finding.timestamp,
      finding.messageId,
      finding.originalMessage,
    ]),
  ]
  return rows.map((row) => row.map(quote).join(',')).join('\r\n')
}
