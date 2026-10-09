export type CitedText = {
  text: string
  source_message_ids: string[]
}

export type CitedItem = {
  source_message_ids: string[]
} & Record<string, string | string[]>

export type GeminiSummary = {
  overview: CitedText
  main_topic: CitedText
  key_points: CitedText[]
  important_messages: Array<CitedItem & { category: string; text: string }>
  tasks: Array<CitedItem & {
    description: string
    assigned_to: string
    due_date: string
    status: 'Pending' | 'Completed' | 'Uncertain'
    priority: 'High' | 'Medium' | 'Low' | 'Uncertain'
    priority_reason: string
  }>
  events: Array<CitedItem & {
    description: string
    datetime: string
    status: 'Confirmed' | 'Changed' | 'Cancelled' | 'Uncertain'
  }>
  decisions: Array<CitedItem & { text: string; status: 'Agreed' | 'Proposed' | 'Unresolved' }>
  changes: Array<CitedItem & { text: string }>
  unanswered_questions: Array<CitedItem & {
    question: string
    asked_by: string
    status: 'Unanswered' | 'Answered later' | 'Uncertain'
  }>
  uncertainties: CitedText[]
  briefing: CitedText[]
  model: string
  partial: boolean
  chunksProcessed: number
  chunksTotal: number
  warnings: string[]
}

export type GeminiStatus = {
  geminiEnabled: boolean
  model: string
}
