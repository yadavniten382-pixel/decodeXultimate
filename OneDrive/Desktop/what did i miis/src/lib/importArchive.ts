import JSZip from 'jszip'
import { parseWhatsAppTextDetailed } from './analysis'

export const MAX_IMPORT_BYTES = 25 * 1024 * 1024
export const MAX_ARCHIVE_UNCOMPRESSED_BYTES = 100 * 1024 * 1024
export const MAX_ARCHIVE_ENTRIES = 2000
export const MAX_CONVERSATION_TEXT_BYTES = 10 * 1024 * 1024

export type ConversationCandidate = {
  path: string
  content: string
  messageCount: number
  score: number
  warnings: string[]
}

export const inspectImportFile = (file: File) => {
  const extension = file.name.toLowerCase().split('.').pop()
  if (extension !== 'txt' && extension !== 'zip') {
    throw new Error('Unsupported file type. Choose a WhatsApp .txt or .zip export.')
  }
  if (file.size > MAX_IMPORT_BYTES) {
    throw new Error('File is too large. The maximum import size is 25 MB.')
  }
}

const rankConversation = (content: string, path: string) => {
  const { messages, warnings } = parseWhatsAppTextDetailed(content, path)
  const namedExport = /(?:^|[\\/])(?:whatsapp\s+)?chat(?:\.txt)?$/i.test(path)
  const score = messages.length * 10 + (namedExport ? 100 : 0)
  return { messages, score, warnings }
}

export const extractWhatsAppConversations = async (
  file: File,
  onProgress?: (progress: number) => void,
): Promise<ConversationCandidate[]> => {
  inspectImportFile(file)
  const extension = file.name.toLowerCase().split('.').pop()
  if (extension === 'txt') {
    const content = (await file.text()).replace(/^\uFEFF/, '')
    if (new Blob([content]).size > MAX_CONVERSATION_TEXT_BYTES) {
      throw new Error('The conversation TXT is too large to import (maximum 10 MB).')
    }
    const { messages, score, warnings } = rankConversation(content, file.name)
    onProgress?.(100)
    if (!messages.length) throw new Error('No supported WhatsApp messages were found in this TXT file.')
    return [{ path: file.name, content, messageCount: messages.length, score, warnings }]
  }

  let archive: JSZip
  try {
    archive = await JSZip.loadAsync(file)
  } catch {
    throw new Error('This ZIP could not be opened. It may be corrupt, encrypted, or unsupported.')
  }
  const entries = Object.values(archive.files).filter((entry) => !entry.dir)
  if (entries.length > MAX_ARCHIVE_ENTRIES) {
    throw new Error('This ZIP contains too many files (maximum 2,000 entries).')
  }
  const textEntries = entries.filter((entry) =>
    entry.name.toLowerCase().endsWith('.txt') &&
    !entry.name.split(/[\\/]/).some((part) => part === '__MACOSX' || part.startsWith('.')),
  )
  if (!textEntries.length) throw new Error('No conversation TXT file was found inside this ZIP.')

  const declaredBytes = textEntries.reduce((total, entry) => {
    const size = (entry as typeof entry & { _data?: { uncompressedSize?: number } })._data?.uncompressedSize
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
      throw new Error(`Could not verify the expanded size of ${entry.name}.`)
    }
    return total + size
  }, 0)
  if (declaredBytes > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
    throw new Error('This ZIP expands to too much text data (maximum 100 MB).')
  }

  const candidates: ConversationCandidate[] = []
  const extractionWarnings: string[] = []
  for (let index = 0; index < textEntries.length; index += 1) {
    const entry = textEntries[index]
    const declaredSize = (entry as typeof entry & { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0
    if (declaredSize > MAX_CONVERSATION_TEXT_BYTES) continue
    try {
      const content = (await entry.async('string')).replace(/^\uFEFF/, '')
      if (new Blob([content]).size > MAX_CONVERSATION_TEXT_BYTES) continue
      const { messages, score, warnings } = rankConversation(content, entry.name)
      if (messages.length) {
        candidates.push({ path: entry.name, content, messageCount: messages.length, score, warnings })
      }
    } catch {
      extractionWarnings.push(`${entry.name} could not be extracted; it may be damaged.`)
    } finally {
      onProgress?.(Math.round(((index + 1) / textEntries.length) * 100))
    }
  }
  if (!candidates.length) {
    const damaged = extractionWarnings.length ? ` ${extractionWarnings.join(' ')}` : ''
    throw new Error(`The ZIP contained TXT files, but none had recognizable WhatsApp messages.${damaged}`)
  }
  return candidates
    .sort((left, right) => right.score - left.score || left.path.localeCompare(right.path))
    .map((candidate) => ({ ...candidate, warnings: [...candidate.warnings, ...extractionWarnings] }))
}
