export type MessageCategory =
  | 'Urgent'
  | 'Announcement'
  | 'Task'
  | 'Deadline'
  | 'Meeting'
  | 'Decision'
  | 'Schedule change'
  | 'Mention'
  | 'Needs reply'
  | 'Advertisement'
  | 'Spam'
  | 'General info'
  | 'Needs review'

export type Finding = {
  id: string
  messageId: string
  category: MessageCategory
  title: string
  summary: string
  source: string
  sender: string
  timestamp: string
  priority: number
  confidence: number
  explanation: string
  originalMessage: string
  userCorrection?: string
  taskTitle?: string
}

export type TaskStatus = 'Pending' | 'In Progress' | 'Completed' | 'Overdue'

export type TaskItem = {
  id: string
  messageId?: string
  title: string
  status: TaskStatus
  priority: 'High' | 'Medium' | 'Low'
  dueDate?: string
  remindAt?: string
  source: string
  message: string
  suggested: boolean
  notes?: string
}

export type ImportedFile = {
  id: string
  name: string
  size: number
  status: 'Ready' | 'Analyzed' | 'Failed'
  messageCount: number
  source: string
}

export type ParsedMessage = {
  id: string
  source: string
  sender: string
  timestamp: string
  text: string
}

const normalizeText = (value: string) => value.replace(/\s+/g, ' ').trim()

const stableMessageId = (source: string, sender: string, timestamp: string, text: string) => {
  const input = `${source}\0${sender}\0${timestamp}\0${normalizeText(text)}`
  let hash = 2166136261
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `${source}-${(hash >>> 0).toString(16)}`
}

const parseTimestamp = (raw: string) => {
  if (!raw) return 'Unknown time'
  const cleaned = raw.replace(/\[|\]/g, '').trim()
  return cleaned
}

export const parseWhatsAppTextDetailed = (content: string, source: string) => {
  const lines = content.split(/\r?\n/)
  if (!lines.some((line) => line.trim())) return { messages: [], warnings: ['The TXT file is empty.'] }

  const messages: ParsedMessage[] = []
  const warnings: string[] = []
  let current: ParsedMessage | null = null
  let ignoredPreambleLines = 0

  const flush = () => {
    if (current && current.text.trim()) {
      current.id = stableMessageId(current.source, current.sender, current.timestamp, current.text)
      messages.push(current)
    }
    current = null
  }

  for (const [index, rawLine] of lines.entries()) {
    const line = rawLine.replace(/^\u200e/, '')
    if (!line.trim() && !current) continue
    const match = line.match(/^(?:\[(.+?)\]|(\d{1,2}[./-]\d{1,2}[./-]\d{2,4}[ ,]+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?|\d{4}[./-]\d{1,2}[./-]\d{1,2}[ ,]+\d{1,2}:\d{2}(?::\d{2})?))\s*(?:-\s*)?(.*)$/i)

    if (match) {
      const timeValue = parseTimestamp(match[1] ?? match[2] ?? 'Unknown time')
      const remainder = (match[3] ?? '').trim()
      const senderMatch = remainder.match(/^([^:]+):\s*(.*)$/)
      const sender = senderMatch ? senderMatch[1].trim() : ''
      const text = senderMatch ? senderMatch[2].trim() : remainder

      flush()
      current = {
        id: '',
        source,
        sender,
        timestamp: timeValue,
        text,
      }
      continue
    }

    if (/^\s*(?:\[|\()?\d{1,4}[./-]\d{1,2}[./-]\d{1,4}(?:,|\s)/.test(line)) {
      flush()
      warnings.push(`Line ${index + 1} resembles a timestamp but could not be parsed; it was not merged into another message.`)
      continue
    }

    if (current) {
      current.text = `${current.text}\n${line}`
    } else if (line.trim()) {
      ignoredPreambleLines += 1
    }
  }

  flush()
  if (ignoredPreambleLines) warnings.push(`${ignoredPreambleLines} non-message line(s) before the first recognizable timestamp were omitted.`)
  return { messages, warnings }
}

export const parseWhatsAppText = (content: string, source: string): ParsedMessage[] =>
  parseWhatsAppTextDetailed(content, source).messages

export const dedupeMessages = (
  existing: ParsedMessage[],
  incoming: ParsedMessage[],
): ParsedMessage[] => {
  const known = new Set(existing.map((message) =>
    JSON.stringify([
      message.sender,
      message.timestamp,
      normalizeText(message.text),
    ]),
  ))
  return incoming.filter((message) => {
    const key = JSON.stringify([
      message.sender,
      message.timestamp,
      normalizeText(message.text),
    ])
    if (known.has(key)) return false
    known.add(key)
    return true
  })
}

const scoreMessage = (text: string, category: MessageCategory) => {
  const normalized = text.toLowerCase()
  let score = 30

  if (normalized.includes('urgent') || normalized.includes('asap') || normalized.includes('immediately')) score += 18
  if (normalized.includes('deadline') || normalized.includes('due by') || normalized.includes('by tomorrow')) score += 20
  if (normalized.includes('meeting') || normalized.includes('call') || normalized.includes('appointment')) score += 18
  if (normalized.includes('rescheduled') || normalized.includes('cancelled') || normalized.includes('moved')) score += 22
  if (normalized.includes('please') || normalized.includes('need')) score += 8
  if (normalized.includes('advertisement') || normalized.includes('offer') || normalized.includes('sale')) score += 14
  if (normalized.includes('forwarded') || normalized.includes('spam')) score += 16
  if (normalized.includes('?')) score += 6
  if (normalized.includes('decision') || normalized.includes('confirmed') || normalized.includes('agreed')) score += 12

  if (category === 'Advertisement' || category === 'Spam') score -= 8
  if (category === 'General info') score = Math.min(score, 42)

  return Math.max(20, Math.min(98, score))
}

export const analyzeMessages = (messages: ParsedMessage[]): Finding[] => {
  return messages.flatMap((message) => {
    const originalText = message.text
    const text = normalizeText(originalText)
    const lowerText = text.toLowerCase()
    const candidates: Finding[] = []

    const addFinding = (
      category: MessageCategory,
      title: string,
      summary: string,
      explanation: string,
      priorityBoost = 0,
      confidence = 0.7,
    ) => {
      const priority = Math.min(98, scoreMessage(text, category) + priorityBoost)
      candidates.push({
        id: `${message.id}-${category}`,
        messageId: message.id,
        category,
        title,
        summary,
        source: message.source,
        sender: message.sender,
        timestamp: message.timestamp,
        priority,
        confidence,
        explanation,
        originalMessage: originalText,
      })
    }

    if (/urgent|asap|immediately|before .*\bpm\b|deadline|due by/.test(lowerText)) {
      addFinding(
        'Urgent',
        'Urgent action flagged',
        text.slice(0, 120),
        'This message includes urgency, a deadline, or direct action needed soon.',
        18,
        0.86,
      )
    }

    if (/meeting|call|appointment|zoom|teams|session|catch up/i.test(lowerText)) {
      addFinding(
        'Meeting',
        'Meeting or appointment',
        text.slice(0, 120),
        'This appears to be a scheduling request or event discussion that may require a calendar entry.',
        10,
        0.8,
      )
    }

    if (/deadline|due by|submit|complete by|before .*\b(am|pm)\b|by tomorrow|by friday/i.test(lowerText)) {
      addFinding(
        'Deadline',
        'Task deadline detected',
        text.slice(0, 120),
        'The message includes a deadline or explicit completion instruction.',
        16,
        0.9,
      )
    }

    if (/task|please do|need to|reminder|finish|submit|bring|update/i.test(lowerText)) {
      addFinding(
        'Task',
        'Assigned task',
        text.slice(0, 120),
        'The message sounds like an assignment or follow-up task to complete.',
        12,
        0.77,
      )
    }

    if (/rescheduled|cancelled|moved|postponed|schedule change|changed to|shifted/i.test(lowerText)) {
      addFinding(
        'Schedule change',
        'Schedule change detected',
        text.slice(0, 140),
        'This message suggests a planned event or meeting has changed and should be reviewed.',
        14,
        0.88,
      )
    }

    if (/announcement|everyone|please note|important|update|sharing/i.test(lowerText)) {
      addFinding(
        'Announcement',
        'Important announcement',
        text.slice(0, 120),
        'The message reads as a broad update or announcement that may affect planning.',
        8,
        0.7,
      )
    }

    if (/\b(you|your|@you|mention|mentioned)\b/.test(lowerText)) {
      addFinding(
        'Mention',
        'Direct mention detected',
        text.slice(0, 120),
        'This message references the user directly and may require attention.',
        10,
        0.8,
      )
    }

    if (/\?/.test(lowerText) || /can you|could you|when can|did you|are you/.test(lowerText)) {
      addFinding(
        'Needs reply',
        'Message may need a reply',
        text.slice(0, 120),
        'This appears to ask a direct question or requests a response.',
        9,
        0.74,
      )
    }

    if (/(decision|agreed|confirmed|approved|we will|let's|okay)/i.test(lowerText)) {
      addFinding(
        'Decision',
        'Decision or commitment',
        text.slice(0, 120),
        'This text records a decision or commitment that may affect future planning.',
        8,
        0.72,
      )
    }

    if (/(offer|sale|limited time|special deal|promotion|discount|flash sale|exclusive|book now)/i.test(lowerText)) {
      addFinding(
        'Advertisement',
        'Likely advertisement',
        text.slice(0, 120),
        'This message looks promotional and may be relevant to marketing or spam screening.',
        4,
        0.68,
      )
    }

    if (/(forwarded many times|forwarded|spam|scam|lottery|winner|claim now)/i.test(lowerText)) {
      addFinding(
        'Spam',
        'Likely spam or repetitive forward',
        text.slice(0, 120),
        'The content matches common spam patterns and low-trust forwarded content.',
        3,
        0.78,
      )
    }

    if (/\b(maybe|possibly|perhaps|not sure|sometime|around|tentative|if possible|might be)\b/i.test(lowerText)) {
      addFinding(
        'Needs review',
        'Ambiguous information needs review',
        text.slice(0, 120),
        'The message uses uncertain language. Confirm its meaning or any date before scheduling or acting.',
        0,
        0.55,
      )
    }

    if (candidates.length === 0) {
      addFinding(
        'General info',
        'General information',
        text.slice(0, 120),
        'This message is informational and does not appear urgent, actionable, or promotional.',
        0,
        0.51,
      )
    }

    return candidates
  })
}

export const extractTasksFromFindings = (findings: Finding[]): TaskItem[] => {
  const actionable = findings.filter((finding) =>
    finding.category === 'Task' ||
    finding.category === 'Urgent' ||
    finding.category === 'Deadline' ||
    finding.category === 'Meeting',
  )
  const unique = new Map<string, Finding>()
  actionable.forEach((finding) => {
    const existing = unique.get(finding.messageId)
    if (!existing || finding.category === 'Task' || finding.category === 'Deadline') {
      unique.set(finding.messageId, finding)
    }
  })
  return [...unique.values()].map((finding) => ({
      id: `task-${finding.id}`,
      messageId: finding.messageId,
      title: finding.title,
      status: 'Pending',
      priority: finding.priority >= 75 ? 'High' : finding.priority >= 48 ? 'Medium' : 'Low',
      source: finding.source,
      message: finding.originalMessage,
      suggested: true,
      notes: finding.explanation,
    }))
}

export const buildDemoData = () => {
  const files: ImportedFile[] = [
    { id: 'demo-1', name: 'College Group.txt', size: 0, status: 'Analyzed', messageCount: 5, source: 'College Group' },
    { id: 'demo-2', name: 'Family Chats.txt', size: 0, status: 'Analyzed', messageCount: 3, source: 'Family' },
  ]

  const sampleMessages: ParsedMessage[] = [
    {
      id: 'demo-msg-1',
      source: 'College Group',
      sender: 'Aarav',
      timestamp: 'Today, 8:42 AM',
      text: 'Urgent: Please submit the design brief by 6 PM today. The client wants the final deck before the meeting at 7.',
    },
    {
      id: 'demo-msg-2',
      source: 'Family',
      sender: 'Mom',
      timestamp: 'Yesterday, 9:28 PM',
      text: 'Your father has moved the doctor appointment to tomorrow at 9:30 AM. Please confirm if you can attend.',
    },
    {
      id: 'demo-msg-3',
      source: 'College Group',
      sender: 'Nisha',
      timestamp: 'Today, 10:15 AM',
      text: 'Can you review the lab report before the 11 AM class? We need a reply today.',
    },
    {
      id: 'demo-msg-4',
      source: 'College Group',
      sender: 'Marketing Team',
      timestamp: 'Today, 1:05 PM',
      text: 'Special launch discount on the 2026 campus kit! Limited time offer, buy now before midnight.',
    },
    {
      id: 'demo-msg-5',
      source: 'Family',
      sender: 'Dad',
      timestamp: 'Today, 7:15 AM',
      text: 'The dentist appointment has been rescheduled to Friday 4:30 PM. Please keep the afternoon free.',
    },
    {
      id: 'demo-msg-6',
      source: 'College Group',
      sender: 'Class Rep',
      timestamp: 'Today, 8:05 AM',
      text: 'Everyone: the library study room is open for group work this afternoon.',
    },
    {
      id: 'demo-msg-7',
      source: 'Family',
      sender: 'Cousin',
      timestamp: 'Today, 8:20 AM',
      text: 'Maybe we can meet sometime next week, but I am not sure yet.',
    },
    {
      id: 'demo-msg-8',
      source: 'College Group',
      sender: 'Class Rep',
      timestamp: 'Today, 8:30 AM',
      text: 'The lab room will be closed Friday for maintenance.',
    },
  ]

  const findings = analyzeMessages(sampleMessages)
  const tasks = extractTasksFromFindings(findings)

  return { files, findings, tasks, messages: sampleMessages }
}
