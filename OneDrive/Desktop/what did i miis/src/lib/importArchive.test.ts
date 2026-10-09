import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { extractWhatsAppConversations, inspectImportFile } from './importArchive'

const chatText = '[09/10/26, 8:30 AM] Asha: नमस्ते 👋\nThis is the second line.'

describe('WhatsApp file imports', () => {
  it('reads plain TXT exports while preserving unicode and multiline messages', async () => {
    const file = new File([chatText], 'Chat.txt')
    const conversations = await extractWhatsAppConversations(file)
    expect(conversations).toHaveLength(1)
    expect(conversations[0]).toMatchObject({
      path: 'Chat.txt',
      messageCount: 1,
    })
    expect(conversations[0].content).toContain('नमस्ते 👋\nThis is the second line.')
  })

  it('finds a nested conversation TXT in ZIP and ignores media', async () => {
    const zip = new JSZip()
    zip.file('WhatsApp/Chat.txt', chatText)
    zip.file('WhatsApp/Media/image.jpg', new Uint8Array([1, 2, 3]))
    const file = new File([await zip.generateAsync({ type: 'blob' })], 'export.zip')
    const progress: number[] = []
    const conversations = await extractWhatsAppConversations(file, (value) => progress.push(value))

    expect(conversations.map((item) => item.path)).toEqual(['WhatsApp/Chat.txt'])
    expect(conversations[0].messageCount).toBe(1)
    expect(progress.at(-1)).toBe(100)
  })

  it('returns multiple plausible TXT candidates for user selection', async () => {
    const zip = new JSZip()
    zip.file('one/Chat.txt', chatText)
    zip.file('two/chat.txt', '[09/11/26, 9:00 AM] Ben: Hello.')
    const file = new File([await zip.generateAsync({ type: 'blob' })], 'many.zip')
    expect(await extractWhatsAppConversations(file)).toHaveLength(2)
  })

  it('rejects corrupt ZIPs, unsupported files, and archives without conversation TXT', async () => {
    await expect(extractWhatsAppConversations(new File(['not a ZIP'], 'bad.zip'))).rejects.toThrow('could not be opened')
    await expect(extractWhatsAppConversations(new File(['x'], 'notes.pdf'))).rejects.toThrow('Unsupported file type')
    const zip = new JSZip()
    zip.file('photo.jpg', new Uint8Array([1]))
    const file = new File([await zip.generateAsync({ type: 'blob' })], 'media.zip')
    await expect(extractWhatsAppConversations(file)).rejects.toThrow('No conversation TXT')
  })

  it('enforces upload size limits before reading a file', () => {
    expect(() => inspectImportFile({ name: 'big.txt', size: 25 * 1024 * 1024 + 1 } as File))
      .toThrow('maximum import size is 25 MB')
  })
})
