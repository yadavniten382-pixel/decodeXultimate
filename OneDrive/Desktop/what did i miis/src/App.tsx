import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import {
  analyzeMessages,
  buildDemoData,
  dedupeMessages,
  extractTasksFromFindings,
  parseWhatsAppText,
  type Finding,
  type ImportedFile,
  type ParsedMessage,
  type TaskItem,
} from './lib/analysis'
import {
  answerLocally,
  applyFeedbackRules,
  exportFindingsCsv,
  type FeedbackRule,
} from './lib/localLearning'
import { extractWhatsAppConversations, type ConversationCandidate } from './lib/importArchive'
import type { GeminiStatus, GeminiSummary } from './lib/geminiSummary'

type StoredData = {
  files: ImportedFile[]
  messages: ParsedMessage[]
  tasks: TaskItem[]
  feedback: FeedbackRule[]
  reminders: string[]
}

const STORAGE_KEY = 'what-did-i-miss.v1'
const navItems = ['My Day', 'Important Messages', 'My Tasks', 'Smart Timetable', 'Ask What Did I Miss', 'Reports', 'Advertisements', 'Imported Conversations', 'Settings']
const categories: Finding['category'][] = ['Urgent', 'Announcement', 'Task', 'Deadline', 'Meeting', 'Decision', 'Schedule change', 'Mention', 'Needs reply', 'Advertisement', 'Spam', 'General info', 'Needs review']
const initialDemo = buildDemoData()
type StagedCandidate = ConversationCandidate & {
  id: string
  uploadName: string
  uploadSize: number
  source: string
  selected: boolean
}
const createLocalId = (prefix: string) => `${prefix}-${crypto.randomUUID()}`
const toLocalDateTimeInput = (value?: string) => {
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}
const formatDateTime = (value?: string) => {
  if (!value) return ''
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : value
}

const emptyStoredData = (): StoredData => ({ files: [], messages: [], tasks: [], feedback: [], reminders: [] })

const readStoredData = (): { data: StoredData; error: string } => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { data: emptyStoredData(), error: '' }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Saved browser data has an unexpected format.')
    }
    const data = parsed as Partial<StoredData>
    if (!Array.isArray(data.files) || !Array.isArray(data.messages) || !Array.isArray(data.tasks)) {
      throw new Error('Saved browser data is missing required lists.')
    }
    return {
      data: {
        files: data.files,
        messages: data.messages,
        tasks: data.tasks,
        feedback: data.feedback ?? [],
        reminders: data.reminders ?? [],
      },
      error: '',
    }
  } catch {
    return {
      data: emptyStoredData(),
      error: 'Saved local data could not be read. It has not been removed; use Settings to delete it or export it if it becomes readable.',
    }
  }
}

function App() {
  const [initialStorage] = useState(readStoredData)
  const [stored, setStored] = useState<StoredData>(initialStorage.data)
  const [storageError, setStorageError] = useState(initialStorage.error)
  const [demoMode, setDemoMode] = useState(false)
  const [demoData, setDemoData] = useState(initialDemo)
  const [demoFeedback, setDemoFeedback] = useState<FeedbackRule[]>([])
  const [activeTab, setActiveTab] = useState('My Day')
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [reportSource, setReportSource] = useState('All conversations')
  const [paste, setPaste] = useState('')
  const [notice, setNotice] = useState('')
  const [importError, setImportError] = useState('')
  const [importProgress, setImportProgress] = useState('')
  const [stagedCandidates, setStagedCandidates] = useState<StagedCandidate[]>([])
  const [geminiStatus, setGeminiStatus] = useState<GeminiStatus | null>(null)
  const [localOnly, setLocalOnly] = useState(true)
  const [summaryConsentOpen, setSummaryConsentOpen] = useState(false)
  const [summaryConsent, setSummaryConsent] = useState(false)
  const [summarySource, setSummarySource] = useState('')
  const [summaryDetail, setSummaryDetail] = useState<'concise' | 'detailed'>('concise')
  const [geminiSummary, setGeminiSummary] = useState<GeminiSummary | null>(null)
  const [summaryError, setSummaryError] = useState('')
  const [summaryLoading, setSummaryLoading] = useState(false)
  const [question, setQuestion] = useState('')
  const [taskTitle, setTaskTitle] = useState('')
  const [taskDate, setTaskDate] = useState('')
  const [taskReminder, setTaskReminder] = useState('')
  const [taskPriority, setTaskPriority] = useState<TaskItem['priority']>('Medium')
  const [taskFilter, setTaskFilter] = useState('All')
  const [notificationPermission, setNotificationPermission] = useState(
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  )
  const fileRef = useRef<HTMLInputElement>(null)
  const storedRef = useRef(stored)
  const summaryAbortRef = useRef<AbortController | null>(null)

  const switchDataMode = (enabled: boolean) => {
    summaryAbortRef.current?.abort()
    setDemoMode(enabled)
    setSummaryLoading(false)
    setSummarySource('')
    setGeminiSummary(null)
    setSummaryConsentOpen(false)
    setSummaryConsent(false)
    setSummaryError('')
  }

  useEffect(() => {
    const controller = new AbortController()
    void fetch('/api/status', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('The local summary service is not reachable.')
        const status = await response.json() as GeminiStatus
        setGeminiStatus(status)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setGeminiStatus(null)
      })
    return () => controller.abort()
  }, [])

  useEffect(() => () => summaryAbortRef.current?.abort(), [])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const current = storedRef.current
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
      const now = Date.now()
      const due = current.tasks.filter((task) =>
        task.remindAt &&
        task.status !== 'Completed' &&
        !current.reminders.includes(task.id) &&
        Number.isFinite(Date.parse(task.remindAt)) &&
        Date.parse(task.remindAt) <= now,
      )
      if (!due.length) return
      due.forEach((task) => new Notification('What Did I Miss reminder', { body: task.title }))
      const next = { ...current, reminders: [...current.reminders, ...due.map((task) => task.id)] }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      } catch {
        setStorageError('Could not save reminder state locally. Your task reminder may repeat after reload.')
      }
      storedRef.current = next
      setStored(next)
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const updateStored = (update: Partial<StoredData>) => {
    const next = { ...stored, ...update }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      setStorageError('')
    } catch {
      setStorageError('Could not save locally. Free browser storage space or export important data.')
    }
    storedRef.current = next
    setStored(next)
  }

  const messages = demoMode ? demoData.messages : stored.messages
  const files = demoMode ? demoData.files : stored.files
  const feedback = demoMode ? demoFeedback : stored.feedback
  const baseFindings = useMemo(() => analyzeMessages(messages), [messages])
  const findings = useMemo(() => applyFeedbackRules(baseFindings, feedback), [baseFindings, feedback])
  const tasks = demoMode ? demoData.tasks : stored.tasks
  const [todayStart] = useState(() => {
    const date = new Date()
    date.setHours(0, 0, 0, 0)
    return date
  })
  const tomorrowStart = new Date(todayStart)
  tomorrowStart.setDate(tomorrowStart.getDate() + 1)
  const datedTasks = tasks.filter((task) => task.dueDate && Number.isFinite(Date.parse(task.dueDate)) && task.status !== 'Completed')
  const overdueTasks = datedTasks.filter((task) => Date.parse(task.dueDate!) < todayStart.getTime())
  const tasksToday = datedTasks.filter((task) => Date.parse(task.dueDate!) >= todayStart.getTime() && Date.parse(task.dueDate!) < tomorrowStart.getTime())
  const filteredFindings = useMemo(() => findings.filter((finding) => {
    const matchesSearch = !search || [
      finding.originalMessage, finding.sender, finding.source, finding.category, finding.title,
    ].join(' ').toLowerCase().includes(search.toLowerCase())
    return matchesSearch && (categoryFilter === 'All' || finding.category === categoryFilter)
  }), [findings, search, categoryFilter])
  const answer = useMemo(() => answerLocally(question, messages, findings), [question, messages, findings])
  const summarySources = useMemo(() => Array.from(new Set(messages.map((message) => message.source))), [messages])
  const summaryMessages = useMemo(
    () => summarySource ? messages.filter((message) => message.source === summarySource) : [],
    [messages, summarySource],
  )

  const openSummaryConsent = () => {
    if (localOnly) {
      setSummaryError('Local-only mode is on. Turn it off before requesting a Gemini summary.')
      return
    }
    if (!summaryMessages.length) {
      setSummaryError('Select an imported conversation before requesting a summary.')
      return
    }
    if (!geminiStatus?.geminiEnabled) {
      setSummaryError('Gemini is not configured or the local summary server is unavailable. Local analysis remains available.')
      return
    }
    setSummaryError('')
    setSummaryConsent(false)
    setSummaryConsentOpen(true)
  }

  const runGeminiSummary = async () => {
    if (localOnly || !summaryConsent || !summaryMessages.length || !geminiStatus?.geminiEnabled) return
    const controller = new AbortController()
    summaryAbortRef.current = controller
    setSummaryLoading(true)
    setSummaryError('')
    try {
      const response = await fetch('/api/summarize', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          detail: summaryDetail,
          messages: summaryMessages.map(({ id, source, sender, timestamp, text }) => ({
            id, source, sender, timestamp, text,
          })),
        }),
      })
      const result = await response.json() as GeminiSummary & { error?: string }
      if (!response.ok) throw new Error(result.error || 'Gemini could not summarize this conversation.')
      setGeminiSummary(result)
      setSummaryConsentOpen(false)
      setSummaryConsent(false)
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setSummaryError('Gemini analysis was cancelled. Your local results are unchanged.')
      } else {
        setSummaryError(error instanceof Error ? error.message : 'Gemini analysis failed. Your local results are unchanged.')
      }
    } finally {
      summaryAbortRef.current = null
      setSummaryLoading(false)
    }
  }

  const cancelGeminiSummary = () => {
    summaryAbortRef.current?.abort()
    setSummaryConsentOpen(false)
    setSummaryConsent(false)
  }

  const importFiles = async (incoming: FileList | File[]) => {
    const selectedFiles = Array.from(incoming)
    if (!selectedFiles.length) return
    setImportError('')
    const prepared: StagedCandidate[] = []
    const errors: string[] = []
    for (const file of selectedFiles) {
      setImportProgress(`Checking ${file.name}…`)
      try {
        const candidates = await extractWhatsAppConversations(file, (progress) => {
          setImportProgress(`Extracting ${file.name} · ${progress}%`)
        })
        candidates.forEach((candidate, index) => {
          const isZip = file.name.toLowerCase().endsWith('.zip')
          const source = isZip ? `${file.name} / ${candidate.path}` : file.name
          prepared.push({
            ...candidate,
            id: createLocalId('candidate'),
            uploadName: file.name,
            uploadSize: file.size,
            source,
            selected: index === 0,
          })
        })
      } catch (error) {
        errors.push(`${file.name}: ${error instanceof Error ? error.message : 'Import could not be read.'}`)
      }
    }
    setImportProgress('')
    if (prepared.length) {
      setStagedCandidates((current) => [...current, ...prepared])
      switchDataMode(false)
      setNotice(`Prepared ${prepared.length} conversation candidate(s). Review the selection, then import them.`)
    }
    if (errors.length) setImportError(errors.join(' '))
    if (!prepared.length && !errors.length) {
      setImportError('No files were selected.')
    }
  }

  const commitStagedImports = () => {
    const selected = stagedCandidates.filter((candidate) => candidate.selected)
    if (!selected.length) {
      setImportError('Select at least one conversation TXT to import.')
      return
    }
    const newFiles: ImportedFile[] = []
    const newMessages: ParsedMessage[] = []
    const errors: string[] = []
    let parsedTotal = 0
    for (const candidate of selected) {
      try {
        const parsed = parseWhatsAppText(candidate.content, candidate.source)
        parsedTotal += parsed.length
        const unique = dedupeMessages([...stored.messages, ...newMessages], parsed)
        if (!parsed.length) {
          errors.push(`${candidate.uploadName}: no supported messages were found.`)
        } else if (unique.length) {
          newMessages.push(...unique)
          newFiles.push({
            id: createLocalId('import'),
            name: candidate.source,
            size: candidate.uploadSize,
            status: 'Analyzed',
            messageCount: unique.length,
            source: candidate.source,
          })
        }
      } catch (error) {
        errors.push(`${candidate.uploadName}: ${error instanceof Error ? error.message : 'Parsing failed.'}`)
      }
    }
    switchDataMode(false)
    updateStored({
      files: [...stored.files, ...newFiles.filter((file) => !stored.files.some((saved) => saved.id === file.id))],
      messages: [...stored.messages, ...newMessages],
      tasks: [...stored.tasks, ...extractTasksFromFindings(analyzeMessages(newMessages))],
    })
    setStagedCandidates((current) => current.filter((candidate) => !selected.includes(candidate)))
    setImportError(errors.join(' '))
    setNotice(`${newMessages.length} new message(s) imported locally${parsedTotal > newMessages.length ? `; ${parsedTotal - newMessages.length} duplicate message(s) skipped` : ''}${newMessages.length === 0 && !errors.length ? '; all selected messages were duplicates' : ''}.`)
  }

  const importPastedText = () => {
    if (!paste.trim()) return
    const lastPastedNumber = stored.files.reduce((highest, file) => {
      const match = file.name.match(/^Pasted conversation(?: (\d+))?$/)
      if (!match) return highest
      return Math.max(highest, match[1] ? Number(match[1]) : 1)
    }, 0)
    const source = lastPastedNumber === 0
      ? 'Pasted conversation'
      : `Pasted conversation ${lastPastedNumber + 1}`
    const parsed = parseWhatsAppText(paste, source)
    const unique = dedupeMessages(stored.messages, parsed)
    switchDataMode(false)
    updateStored({
      messages: [...stored.messages, ...unique],
      files: unique.length ? [...stored.files, {
        id: createLocalId('paste'),
        name: source,
        size: new Blob([paste]).size,
        status: 'Analyzed',
        messageCount: unique.length,
        source,
      }] : stored.files,
      tasks: [...stored.tasks, ...extractTasksFromFindings(analyzeMessages(unique))],
    })
    setNotice(parsed.length ? `${unique.length} new message(s) imported${unique.length < parsed.length ? '; duplicates skipped' : ''}.` : 'No supported WhatsApp messages were found.')
    setPaste('')
  }

  const clearData = () => {
    if (!window.confirm('Delete all imported messages, tasks, saved feedback, and reminders from this browser?')) return
    cancelGeminiSummary()
    try {
      localStorage.removeItem(STORAGE_KEY)
      setStorageError('')
    } catch {
      setStorageError('The browser refused to delete local data. Check browser storage permissions and try again.')
      return
    }
    const empty = { files: [], messages: [], tasks: [], feedback: [], reminders: [] }
    storedRef.current = empty
    setStored(empty)
    switchDataMode(false)
    setStagedCandidates([])
    setGeminiSummary(null)
    setSummarySource('')
    setNotice('All locally stored data was deleted.')
  }

  const removeImport = (file: ImportedFile) => {
    if (summarySource === file.source) {
      summaryAbortRef.current?.abort()
      setSummarySource('')
      setGeminiSummary(null)
      setSummaryConsentOpen(false)
    }
    if (demoMode) {
      const removedMessageIds = new Set(
        demoData.messages.filter((message) => message.source === file.source).map((message) => message.id),
      )
      setDemoData((current) => ({
        ...current,
        files: current.files.filter((item) => item.id !== file.id),
        messages: current.messages.filter((message) => message.source !== file.source),
        tasks: current.tasks.filter((task) =>
          task.source !== file.source && (!task.messageId || !removedMessageIds.has(task.messageId)),
        ),
      }))
      return
    }
    const removedMessageIds = new Set(
      stored.messages.filter((message) => message.source === file.source).map((message) => message.id),
    )
    const removedTasks = stored.tasks.filter((task) =>
      task.source === file.source || (task.messageId && removedMessageIds.has(task.messageId)),
    )
    updateStored({
      files: stored.files.filter((item) => item.id !== file.id),
      messages: stored.messages.filter((message) => message.source !== file.source),
      tasks: stored.tasks.filter((task) => !removedTasks.includes(task)),
      reminders: stored.reminders.filter((id) => !removedTasks.some((task) => task.id === id)),
    })
  }

  const addFeedback = (finding: Finding, preference: FeedbackRule['preference']) => {
    const phrase = finding.originalMessage.toLowerCase().split(/\s+/).slice(0, 6).join(' ')
    const rule: FeedbackRule = {
      id: createLocalId(`${finding.id}-${preference}`),
      category: finding.category,
      phrase,
      preference,
    }
    if (demoMode) setDemoFeedback((current) => [...current, rule])
    else updateStored({ feedback: [...stored.feedback, rule] })
    setNotice(`Saved local preference: ${finding.category} messages like this marked ${preference === 'useful' ? 'useful' : 'not relevant'}.`)
  }

  const correctCategory = (finding: Finding, category: Finding['category']) => {
    const rule: FeedbackRule = {
      id: createLocalId(`${finding.id}-category`),
      originalCategory: finding.category,
      category,
      phrase: finding.originalMessage.toLowerCase().split(/\s+/).slice(0, 6).join(' '),
      preference: 'correct-category',
    }
    if (demoMode) setDemoFeedback((current) => [...current, rule])
    else updateStored({ feedback: [...stored.feedback, rule] })
    setNotice('Saved your category correction locally. The original message remains available as evidence.')
  }

  const addTask = () => {
    if (!taskTitle.trim()) return
    const task: TaskItem = {
      id: createLocalId('manual'),
      title: taskTitle.trim(),
      status: 'Pending',
      priority: taskPriority,
      dueDate: taskDate ? new Date(taskDate).toISOString() : undefined,
      remindAt: taskReminder ? new Date(taskReminder).toISOString() : undefined,
      source: 'Created by you',
      message: 'User-created task; not extracted from a chat.',
      suggested: false,
    }
    if (demoMode) setDemoData((current) => ({ ...current, tasks: [task, ...current.tasks] }))
    else updateStored({ tasks: [task, ...stored.tasks] })
    setTaskTitle('')
    setTaskDate('')
    setTaskReminder('')
  }

  const updateTask = (task: TaskItem, patch: Partial<TaskItem>) => {
    const reminders = 'remindAt' in patch && patch.remindAt !== task.remindAt
      ? stored.reminders.filter((id) => id !== task.id)
      : stored.reminders
    if (demoMode) {
      setDemoData((current) => ({
        ...current,
        tasks: current.tasks.map((item) => item.id === task.id ? { ...item, ...patch } : item),
      }))
      return
    }
    updateStored({
      tasks: stored.tasks.map((item) => item.id === task.id ? { ...item, ...patch } : item),
      reminders,
    })
  }

  const deleteTask = (task: TaskItem) => {
    if (demoMode) {
      setDemoData((current) => ({ ...current, tasks: current.tasks.filter((item) => item.id !== task.id) }))
      return
    }
    updateStored({
      tasks: stored.tasks.filter((item) => item.id !== task.id),
      reminders: stored.reminders.filter((id) => id !== task.id),
    })
  }

  const resetDemo = () => {
    setDemoData(initialDemo)
    setDemoFeedback([])
    switchDataMode(true)
  }

  const requestNotifications = async () => {
    if (typeof Notification === 'undefined') {
      setNotificationPermission('unsupported')
      return
    }
    const permission = await Notification.requestPermission()
    setNotificationPermission(permission)
    setNotice(permission === 'granted'
      ? 'Browser notifications are permitted while this app is open; reminders are not guaranteed after the browser closes.'
      : 'Browser notifications were not enabled.')
  }

  const downloadReport = (format: 'csv' | 'json' | 'txt') => {
    const reportFindings = findings.filter((finding) =>
      reportSource === 'All conversations' || finding.source === reportSource,
    )
    const reportTasks = tasks.filter((task) =>
      reportSource === 'All conversations' || task.source === reportSource,
    )
    const report = format === 'csv'
      ? exportFindingsCsv(reportFindings)
      : format === 'json'
        ? JSON.stringify({ generatedAt: new Date().toISOString(), findings: reportFindings, tasks: reportTasks }, null, 2)
        : reportFindings.map((finding) =>
          `${finding.category}: ${finding.title}\n${finding.originalMessage}\nSource: ${finding.source} · ${finding.sender} · ${finding.timestamp} · ${finding.messageId}`,
        ).join('\n\n')
    const blob = new Blob([report], { type: format === 'json' ? 'application/json' : 'text/plain' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `what-did-i-miss-report.${format}`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const showMessage = (id: string) => {
    const message = messages.find((item) => item.id === id)
    if (message) window.alert(`${message.source}\n${message.sender} · ${message.timestamp}\n\n${message.text}`)
  }

  const renderFinding = (finding: Finding) => (
    <article className="card finding-card" key={finding.id}>
      <div className="card-topline">
        <span className="pill category-pill">{finding.category}</span>
        <span className="score">{finding.priority}/100</span>
      </div>
      <h3>{finding.title}</h3>
      {finding.userCorrection && <p className="correction-note">{finding.userCorrection}</p>}
      <p>{finding.summary}</p>
      <div className="meta-row"><span>{finding.source}</span><span>{finding.sender}</span><span>{finding.timestamp}</span></div>
      <p className="explanation">{finding.explanation}{finding.confidence < 0.75 ? ' Needs review.' : ''}</p>
      <small>Evidence · Message {finding.messageId}</small>
      <blockquote>{finding.originalMessage}</blockquote>
      <div className="inline-actions">
        <button type="button" className="secondary" onClick={() => showMessage(finding.messageId)}>Open source</button>
        <button type="button" onClick={() => addFeedback(finding, 'useful')}>Useful</button>
        <button type="button" onClick={() => addFeedback(finding, 'not-relevant')}>Not relevant</button>
        <label>Correct category<select value={finding.category} onChange={(event) => correctCategory(finding, event.target.value as Finding['category'])}>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
      </div>
    </article>
  )

  const renderEvidenceLinks = (ids: string[]) => (
    <div className="summary-evidence">
      {ids.map((id) => {
        const message = messages.find((item) => item.id === id)
        return message
          ? <button key={id} type="button" className="link-button" onClick={() => showMessage(id)}>
              Open source · {message.source} · {message.sender || 'System'} · {message.timestamp}
            </button>
          : null
      })}
    </div>
  )

  const renderCitedCard = (title: string, text: string, ids: string[], detail = '') => (
    <article className="summary-result-card" key={`${title}-${ids.join('-')}-${text}`}>
      <h4>{title}</h4>
      {detail && <p className="summary-detail">{detail}</p>}
      <p>{text}</p>
      {renderEvidenceLinks(ids)}
    </article>
  )

  const renderGeminiSummary = () => (
    <section className="panel summary-panel">
      <div className="panel-header">
        <div>
          <h2>Conversation summary</h2>
          <p>Local rule-based analysis stays active. Gemini is optional and only receives a conversation after your explicit consent.</p>
        </div>
        <span className={`pill ${geminiStatus?.geminiEnabled ? 'summary-ready' : 'summary-local'}`}>
          {geminiStatus?.geminiEnabled ? `Gemini available · ${geminiStatus.model}` : 'Local-only available'}
        </span>
      </div>
      <div className="summary-controls">
        <label>Conversation
          <select aria-label="Conversation to summarize" value={summarySource} onChange={(event) => {
            setSummarySource(event.target.value)
            setGeminiSummary(null)
            setSummaryError('')
            setSummaryConsentOpen(false)
          }}>
            <option value="">Choose a conversation</option>
            {summarySources.map((source) => <option key={source} value={source}>{source}</option>)}
          </select>
        </label>
        <label>Summary length
          <select aria-label="Summary detail" value={summaryDetail} onChange={(event) => setSummaryDetail(event.target.value as 'concise' | 'detailed')}>
            <option value="concise">Concise</option>
            <option value="detailed">Detailed</option>
          </select>
        </label>
        <label className="summary-local-toggle">
          <input type="checkbox" checked={localOnly} onChange={(event) => {
            if (event.target.checked) cancelGeminiSummary()
            setLocalOnly(event.target.checked)
          }} />
          Local-only mode (do not send chat text)
        </label>
      </div>
      <p className="privacy-note">Using Gemini sends the selected conversation’s messages, sender labels, timestamps, and source labels to Google for processing. The server does not store or log chat text. No content is sent in local-only mode.</p>
      <div className="inline-actions">
        <button type="button" className="primary" disabled={localOnly || !geminiStatus?.geminiEnabled || summaryLoading} onClick={openSummaryConsent}>
          {geminiSummary ? 'Generate again' : 'Review and generate Gemini summary'}
        </button>
        {summaryLoading && <button type="button" className="danger" onClick={cancelGeminiSummary}>Cancel analysis</button>}
        {summaryError && !summaryLoading && <button type="button" onClick={openSummaryConsent} disabled={localOnly || !geminiStatus?.geminiEnabled}>Retry with consent</button>}
      </div>
      {!geminiStatus && <p className="notice" role="status">The local summary server is not reachable. Local analysis still works.</p>}
      {geminiStatus && !geminiStatus.geminiEnabled && <p className="notice" role="status">Gemini is not configured. Add your key to the server-side .env.local file and restart to enable it.</p>}
      {summaryLoading && <p className="notice" role="status">Analyzing {summaryMessages.length} messages in bounded chronological chunks…</p>}
      {summaryError && <p className="summary-error" role="alert">{summaryError}</p>}
      {summaryConsentOpen && (
        <div className="consent-box">
          <h3>Review before sending</h3>
          <p>You selected <strong>{summarySource}</strong> ({summaryMessages.length} messages). The selected messages and their evidence metadata will be sent to Google Gemini. This is optional; you can cancel and keep using local analysis.</p>
          <label className="consent-check">
            <input type="checkbox" checked={summaryConsent} onChange={(event) => setSummaryConsent(event.target.checked)} />
            I understand and consent to sending this conversation to Google Gemini for summarization.
          </label>
          <div className="inline-actions">
            <button type="button" className="primary" disabled={!summaryConsent || summaryLoading} onClick={() => void runGeminiSummary()}>
              Send selected messages to Gemini
            </button>
            <button type="button" onClick={cancelGeminiSummary}>Cancel</button>
          </div>
        </div>
      )}
      {geminiSummary && (
        <div className="summary-results">
          <p className="summary-source-label">
            Gemini-generated · {geminiSummary.model} · {geminiSummary.chunksProcessed}/{geminiSummary.chunksTotal} chunks
            {geminiSummary.partial ? ' · Partial result' : ''}
          </p>
          {geminiSummary.warnings.map((warning) => <p className="summary-error" role="status" key={warning}>{warning}</p>)}
          <section>
            <h3>Executive summary</h3>
            {renderCitedCard('Overview', geminiSummary.overview.text, geminiSummary.overview.source_message_ids)}
            {renderCitedCard('Main topic and purpose', geminiSummary.main_topic.text, geminiSummary.main_topic.source_message_ids)}
            <h4>Key points</h4>
            {geminiSummary.key_points.map((item) => renderCitedCard('Key point', item.text, item.source_message_ids))}
          </section>
          <section>
            <h3>Important messages</h3>
            {geminiSummary.important_messages.map((item) => renderCitedCard(item.category, item.text, item.source_message_ids))}
          </section>
          <section>
            <h3>Tasks and action items</h3>
            {geminiSummary.tasks.map((item) => renderCitedCard(item.description, `Priority: ${item.priority}`, item.source_message_ids,
              `Assigned to: ${item.assigned_to || 'Not specified'} · Due: ${item.due_date || 'Not specified'} · Status: ${item.status}${item.priority_reason ? ` · Priority reason: ${item.priority_reason}` : ''}`))}
            {!geminiSummary.tasks.length && <p>No supported tasks were identified.</p>}
          </section>
          <section>
            <h3>Deadlines, events, and schedule</h3>
            {geminiSummary.events.map((item) => renderCitedCard(item.description, item.datetime || 'Date/time not specified', item.source_message_ids, item.status))}
            {!geminiSummary.events.length && <p>No supported event or deadline was identified.</p>}
          </section>
          <section>
            <h3>Decisions and commitments</h3>
            {geminiSummary.decisions.map((item) => renderCitedCard(item.status, item.text, item.source_message_ids))}
          </section>
          <section>
            <h3>Conversation changes and follow-ups</h3>
            {geminiSummary.changes.map((item) => renderCitedCard('Change or follow-up', item.text, item.source_message_ids))}
          </section>
          <section>
            <h3>Questions and unanswered items</h3>
            {geminiSummary.unanswered_questions.map((item) => renderCitedCard(item.question, item.status, item.source_message_ids, `Asked by: ${item.asked_by || 'Not specified'}`))}
          </section>
          <section>
            <h3>Uncertainties to review</h3>
            {geminiSummary.uncertainties.map((item) => renderCitedCard('Needs review', item.text, item.source_message_ids))}
          </section>
          <section>
            <h3>30-second briefing</h3>
            {geminiSummary.briefing.slice(0, 5).map((item, index) => renderCitedCard(`Point ${index + 1}`, item.text, item.source_message_ids))}
          </section>
        </div>
      )}
    </section>
  )

  const renderDashboard = () => (
    <>
      {demoMode && <div className="demo-banner">DEMO DATA — FICTIONAL EXAMPLE MESSAGES <button onClick={() => switchDataMode(false)}>Exit demo</button></div>}
      <section className="hero-panel">
        <div><p className="eyebrow">Your local briefing</p><h2>{demoMode ? 'A fictional example day' : 'What did you miss?'}</h2><p>Based on {messages.length} {demoMode ? 'fictional ' : ''}imported messages. Local analysis is always active; Gemini is optional and requires your consent.</p></div>
        <div className="hero-actions"><button className="secondary" onClick={() => fileRef.current?.click()}>Import conversations</button><button className="primary" onClick={() => setActiveTab('Reports')}>View report</button></div>
      </section>
      <div className="stats-grid">
        <div className="stat-card"><strong>{findings.filter((item) => item.priority >= 70).length}</strong><span>Important findings</span></div>
        <div className="stat-card"><strong>{tasks.filter((item) => item.status === 'Pending').length}</strong><span>Open tasks</span></div>
        <div className="stat-card"><strong>{findings.filter((item) => item.category === 'Needs reply').length}</strong><span>Questions to review</span></div>
        <div className="stat-card"><strong>{findings.filter((item) => item.category === 'Advertisement' || item.category === 'Spam').length}</strong><span>Likely promotions / spam</span></div>
      </div>
      <div className="panel-grid two-up">
        <section className="panel"><h3>Due today ({tasksToday.length}) · Overdue ({overdueTasks.length})</h3>{[...overdueTasks, ...tasksToday].map((task) => <div className="task-row" key={task.id}><span>{task.title} — {formatDateTime(task.dueDate)}</span><button onClick={() => updateTask(task, { status: 'Completed' })}>Complete</button></div>)}{!tasksToday.length && !overdueTasks.length && <p className="empty-state">No confirmed task due dates today or overdue. Uncertain chat dates are not converted into due dates.</p>}</section>
        <section className="panel"><h3>Upcoming meetings and deadlines</h3>{findings.filter((item) => item.category === 'Meeting' || item.category === 'Deadline').slice(0, 5).map((item) => <div className="evidence-row" key={item.id}><p>{item.originalMessage}</p><small>{item.category} · {item.timestamp} · {item.source}</small></div>)}{!findings.some((item) => item.category === 'Meeting' || item.category === 'Deadline') && <p className="empty-state">No meeting or explicit deadline evidence found.</p>}</section>
      </div>
      <div className="panel-grid two-up">
        <section className="panel"><h3>Needs your attention</h3>{findings.filter((item) => item.priority >= 70).slice(0, 5).map(renderFinding)}{!findings.some((item) => item.priority >= 70) && <p className="empty-state">No high-priority findings. Import a chat to begin.</p>}</section>
        <section className="panel"><h3>Open tasks</h3>{tasks.filter((task) => task.status !== 'Completed').slice(0, 6).map((task) => <div className="task-row" key={task.id}><div><strong>{task.title}</strong><span>{task.dueDate || 'No confirmed due date'} · {task.priority}</span>{task.messageId && <button className="link-button" onClick={() => showMessage(task.messageId!)}>View source message</button>}</div><button onClick={() => updateTask(task, { status: 'Completed' })}>Complete</button></div>)}{!tasks.length && <p className="empty-state">No tasks yet.</p>}</section>
      </div>
      <section className="panel"><h3>Recent schedule changes and questions</h3><div className="finding-grid">{findings.filter((item) => ['Schedule change', 'Meeting', 'Needs reply'].includes(item.category)).slice(0, 6).map(renderFinding)}</div></section>
    </>
  )

  const renderTasks = () => (
    <section className="panel">
      <div className="panel-header"><h2>Task manager</h2><select value={taskFilter} onChange={(event) => setTaskFilter(event.target.value)}><option>All</option><option>Pending</option><option>In Progress</option><option>Completed</option></select></div>
      <div className="form-grid"><input value={taskTitle} onChange={(event) => setTaskTitle(event.target.value)} placeholder="Task title" /><label>Due date/time (optional)<input type="datetime-local" value={taskDate} onChange={(event) => setTaskDate(event.target.value)} /></label><label>Reminder time (optional)<input type="datetime-local" value={taskReminder} onChange={(event) => setTaskReminder(event.target.value)} /></label><select value={taskPriority} onChange={(event) => setTaskPriority(event.target.value as TaskItem['priority'])}><option>High</option><option>Medium</option><option>Low</option></select><button className="primary" onClick={addTask}>Add task</button></div>
      <div className="task-list">{tasks.filter((task) => taskFilter === 'All' || task.status === taskFilter).map((task) => <div className="task-row" key={task.id}><div><input aria-label="Edit task title" value={task.title} onChange={(event) => updateTask(task, { title: event.target.value })} /><label>Due<input aria-label="Edit due date" type="datetime-local" value={toLocalDateTimeInput(task.dueDate)} onChange={(event) => updateTask(task, { dueDate: event.target.value ? new Date(event.target.value).toISOString() : undefined })} /></label><small>{task.source} · {task.dueDate ? formatDateTime(task.dueDate) : 'No confirmed due date'}</small>{task.messageId && <button className="link-button" onClick={() => showMessage(task.messageId!)}>Open source message</button>}</div><div className="task-actions"><select value={task.status} onChange={(event) => updateTask(task, { status: event.target.value as TaskItem['status'] })}><option>Pending</option><option>In Progress</option><option>Completed</option><option>Overdue</option></select><select value={task.priority} onChange={(event) => updateTask(task, { priority: event.target.value as TaskItem['priority'] })}><option>High</option><option>Medium</option><option>Low</option></select><button className="danger" onClick={() => deleteTask(task)}>Delete</button></div></div>)}</div>
      {!tasks.length && <p className="empty-state">Add a personal task or import a conversation with actionable messages.</p>}
    </section>
  )

  const renderMessages = () => (
    <section className="panel">
      <div className="panel-header"><h2>{activeTab}</h2><div className="filters"><input aria-label="Search messages" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search messages, senders, sources..." /><select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}><option>All</option>{Array.from(new Set(findings.map((item) => item.category))).map((item) => <option key={item}>{item}</option>)}</select></div></div>
      <div className="finding-grid">{filteredFindings.filter((item) => activeTab !== 'Advertisements' || ['Advertisement', 'Spam'].includes(item.category)).map(renderFinding)}</div>
      {!filteredFindings.length && <p className="empty-state">No matching source-backed findings. Try another filter or import conversations.</p>}
    </section>
  )

  const renderReport = () => (
    <>
      {renderGeminiSummary()}
      <div className="panel-grid two-up">
        <section className="panel"><h2>Evidence-backed report</h2><p>Each item below is generated from an imported message and includes its original source. General informational messages are omitted from the report sections unless requested.</p>
          <label>Conversation <select value={reportSource} onChange={(event) => setReportSource(event.target.value)}><option>All conversations</option>{Array.from(new Set(messages.map((item) => item.source))).map((source) => <option key={source}>{source}</option>)}</select></label>
          {['Announcement', 'Urgent', 'Task', 'Deadline', 'Meeting', 'Schedule change', 'Needs reply', 'Advertisement', 'Spam', 'Needs review'].map((category) => {
            const items = findings.filter((item) => item.category === category && (reportSource === 'All conversations' || item.source === reportSource))
            return <div key={category}><h3>{category} ({items.length})</h3>{items.slice(0, 5).map((item) => <p key={item.id}><button className="link-button" onClick={() => showMessage(item.messageId)}>{item.originalMessage}</button> — {item.source}, {item.timestamp}; source ID {item.messageId}</p>)}</div>
          })}
          <div className="inline-actions"><button onClick={() => downloadReport('txt')}>Export text</button><button onClick={() => downloadReport('csv')}>Export CSV</button><button onClick={() => downloadReport('json')}>Export JSON</button></div>
        </section>
        <section className="panel"><h2>Ask locally</h2><input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="What deadlines were mentioned?" /><h3>{answer.heading}</h3><p>{answer.note}</p>{answer.items.map((item) => <div key={item.id} className="evidence-row"><p>{item.title}: {item.originalMessage}</p><button onClick={() => showMessage(item.messageId)}>Open {item.messageId}</button></div>)}</section>
      </div>
    </>
  )

  const renderImports = () => (
    <div className="panel-grid two-up">
      <section className="panel">
        <h2>Imported conversations</h2>
        <p>Import one or more WhatsApp TXT exports or ZIP archives. ZIP extraction and local parsing happen in your browser; media files are ignored.</p>
        <div className="drop-zone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
          event.preventDefault()
          void importFiles(event.dataTransfer.files)
        }}>
          Drop WhatsApp .txt or .zip exports here, or <button type="button" onClick={() => fileRef.current?.click()}>choose files</button>
        </div>
        {stagedCandidates.length > 0 && (
          <div className="staged-imports">
            <h3>Review conversation TXT files</h3>
            <p>The most likely TXT in each archive is preselected. Review alternate candidates, choose the conversations you want, and exclude any that do not belong. Media is ignored.</p>
            {stagedCandidates.map((candidate) => {
              const checkboxId = `import-candidate-${candidate.id}`
              return (
                <div className="staged-candidate" key={candidate.id}>
                  <input id={checkboxId} type="checkbox" checked={candidate.selected} onChange={(event) => {
                    setStagedCandidates((current) => current.map((item) =>
                      item.id === candidate.id ? { ...item, selected: event.target.checked } : item,
                    ))
                  }} />
                  <label htmlFor={checkboxId}>
                    <strong>{candidate.uploadName}</strong> · {candidate.path} · {candidate.messageCount} parsed message(s)
                    {candidate.warnings.length > 0 && <small className="parse-warning"> {candidate.warnings.join(' ')}</small>}
                  </label>
                  <button type="button" className="link-button" onClick={() => {
                    setStagedCandidates((current) => current.filter((item) => item.id !== candidate.id))
                  }}>Remove</button>
                </div>
              )
            })}
            <button type="button" className="primary" onClick={commitStagedImports}>
              Import selected conversations ({stagedCandidates.filter((candidate) => candidate.selected).length})
            </button>
          </div>
        )}
        <ul className="file-list">{files.map((file) => <li key={file.id}><span>{file.name} · {file.messageCount} messages</span><button className="danger" onClick={() => removeImport(file)}>Remove</button></li>)}</ul>
      </section>
      <section className="panel"><h2>Paste export text</h2><textarea value={paste} onChange={(event) => setPaste(event.target.value)} placeholder="Paste WhatsApp-exported text here..." /><button className="primary" onClick={importPastedText}>Import pasted messages</button><hr /><h3>Try fictional demo</h3><p>Demo messages are isolated from imported user data.</p><button onClick={() => switchDataMode(true)}>Enter demo mode</button><button onClick={() => switchDataMode(false)}>Begin real import</button><button onClick={resetDemo}>Reset demo</button></section>
    </div>
  )

  const renderSettings = () => (
    <div className="panel-grid two-up">    <section className="panel"><h2>Settings & privacy</h2><p>Learning is local adaptive rules and saved preferences; this does not train a large AI model.</p><p>{feedback.length} {demoMode ? 'temporary demo' : 'saved'} feedback rule(s). {demoMode && 'Demo feedback is not saved to your real data.'}</p><ul>{feedback.map((rule) => <li key={rule.id}>{rule.preference === 'correct-category' ? `Correction: ${rule.originalCategory} → ${rule.category}` : `${rule.category}: ${rule.preference}`} for “{rule.phrase}” <button onClick={() => demoMode ? setDemoFeedback((current) => current.filter((item) => item.id !== rule.id)) : updateStored({ feedback: stored.feedback.filter((item) => item.id !== rule.id) })}>Undo</button></li>)}</ul><button onClick={() => demoMode ? setDemoFeedback([]) : updateStored({ feedback: [] })}>Reset learned preferences</button><button onClick={() => switchDataMode(true)}>Use fictional demo</button></section><section className="panel"><h2>Reminders and data</h2><p>Notifications: {notificationPermission}. Browser reminders only run while this app is open.</p><button onClick={() => void requestNotifications()}>Enable browser notifications</button><button onClick={clearData} className="danger">Delete all local data</button><p>Imported chats, tasks, reminders, and feedback persist in this browser using localStorage. Chat text is not uploaded unless you explicitly consent to a Gemini summary.</p></section></div>
  )

  const content = () => {
    switch (activeTab) {
      case 'My Day': return renderDashboard()
      case 'My Tasks':
      case 'Smart Timetable': return renderTasks()
      case 'Ask What Did I Miss': return renderReport()
      case 'Reports': return renderReport()
      case 'Imported Conversations': return renderImports()
      case 'Settings': return renderSettings()
      default: return renderMessages()
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-wrap"><div className="brand-mark">W</div><div><strong>What Did I Miss</strong><small>Never miss an important message, deadline, or decision.</small></div></div>
        <nav className="nav-menu" aria-label="Main navigation">{navItems.map((item) => <button key={item} className={item === activeTab ? 'nav-item active' : 'nav-item'} onClick={() => setActiveTab(item)}>{item}</button>)}</nav>
        <div className="sidebar-card"><p>Private by default</p><strong>Local analysis by default. Gemini requires consent.</strong></div>
      </aside>
      <main className="main-panel">
        <input ref={fileRef} hidden type="file" multiple accept=".txt,.zip,text/plain,application/zip" onChange={(event) => { if (event.target.files) void importFiles(event.target.files); event.target.value = '' }} />
        <header className="topbar"><div><p className="eyebrow">Never miss an important message, deadline, or decision.</p><h1>What Did I Miss</h1></div><div className="hero-actions"><button className="secondary" onClick={() => switchDataMode(true)}>Fictional demo</button><button className="primary" onClick={() => fileRef.current?.click()}>Import .txt / .zip</button></div></header>
        <div className="toolbar"><input aria-label="Search imported messages" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search imported messages..." /><button onClick={() => setActiveTab('Reports')}>Reports</button></div>
        {notice && <p className="notice" role="status">{notice}<button aria-label="Dismiss notice" onClick={() => setNotice('')}>×</button></p>}
        {importProgress && <p className="notice" role="status" aria-live="polite">{importProgress}</p>}
        {importError && <p className="summary-error" role="alert">{importError}<button type="button" className="link-button" onClick={() => setActiveTab('Imported Conversations')}>Review imports</button></p>}
        {storageError && <p className="summary-error" role="alert">{storageError}</p>}
        {stagedCandidates.length > 0 && activeTab !== 'Imported Conversations' && <button type="button" className="secondary" onClick={() => setActiveTab('Imported Conversations')}>Review extracted conversation files</button>}
        {demoMode && activeTab !== 'My Day' && <p className="demo-banner">DEMO DATA — FICTIONAL EXAMPLE MESSAGES</p>}
        {content()}
      </main>
    </div>
  )
}

export default App
