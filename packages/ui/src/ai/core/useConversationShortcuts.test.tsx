// @vitest-environment jsdom
import { act, fireEvent, renderHook } from '@testing-library/react'
import type { ChatMessage as Message } from '../types'
import {
  lastAssistantContent,
  replyText,
  useConversationShortcuts,
  wholeReplyText,
} from './useKeyboardShortcuts'

const toast = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }))
vi.mock('../../components/Toast', () => ({ toast }))
vi.mock('../utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils')>()),
  isMac: () => true,
}))

const agentReply: Message = {
  id: 'a1',
  role: 'assistant',
  content: null,
  parts: [
    { kind: 'text', text: 'Stopping gpu-a.' },
    { kind: 'tool_call', id: 'c1', name: 'Bash', args: '{}', status: 'ok' },
    { kind: 'text', text: 'It is stopped.' },
  ],
}

describe('replyText', () => {
  it("is a reply's content, or an agent turn's text parts", () => {
    expect(replyText({ id: 'm', role: 'assistant', content: 'Hello' })).toBe('Hello')
    expect(replyText(agentReply)).toBe('Stopping gpu-a.\n\nIt is stopped.')
  })

  it("finds the last reply's text through an agent turn", () => {
    expect(lastAssistantContent([{ id: 'u', role: 'user', content: 'stop' }, agentReply])).toBe(
      'Stopping gpu-a.\n\nIt is stopped.',
    )
  })
})

// One reply the host split where a page starts, then the end of it.
const replyStart: Message = {
  id: 'a1',
  role: 'assistant',
  parts: [{ kind: 'text', text: 'Stopping gpu-a.' }],
}
const replyEnd: Message = {
  id: 'a1-2',
  role: 'assistant',
  continues: true,
  parts: [{ kind: 'text', text: 'It is stopped.' }],
}

describe('a reply split across messages', () => {
  it('reads as one, from any of its messages', () => {
    const messages = [{ id: 'u', role: 'user', content: 'stop' }, replyStart, replyEnd]
    expect(wholeReplyText(messages, 'a1')).toBe('Stopping gpu-a.\n\nIt is stopped.')
    expect(wholeReplyText(messages, 'a1-2')).toBe('Stopping gpu-a.\n\nIt is stopped.')
    expect(lastAssistantContent(messages)).toBe('Stopping gpu-a.\n\nIt is stopped.')
  })

  it("asks the host for the rest of the last reply when its start isn't loaded", async () => {
    const loadReply = vi.fn().mockResolvedValue('the whole reply')
    expect(await lastAssistantContent([replyEnd], loadReply)).toBe('the whole reply')
    expect(loadReply).toHaveBeenCalledWith('a1-2')
    expect(lastAssistantContent([replyStart, replyEnd], loadReply)).toBe(
      'Stopping gpu-a.\n\nIt is stopped.',
    )
    expect(lastAssistantContent([replyEnd])).toBe('It is stopped.')
  })
})

describe('useConversationShortcuts', () => {
  const press = (key: string) => fireEvent.keyDown(document, { key, metaKey: true, shiftKey: true })

  beforeEach(() => {
    toast.success.mockReset()
    toast.info.mockReset()
    toast.error.mockReset()
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
  })

  it('starts a new one, searches, and copies the last reply', async () => {
    const onNew = vi.fn()
    const onSearch = vi.fn()
    renderHook(() => useConversationShortcuts({ onNew, onSearch, lastReply: () => 'the reply' }))

    press('O')
    press('F')
    await act(async () => {
      press('C')
    })

    expect(onNew).toHaveBeenCalledTimes(1)
    expect(onSearch).toHaveBeenCalledTimes(1)
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('the reply')
    expect(toast.success).toHaveBeenCalled()
  })

  it('says there is nothing to copy without a reply', async () => {
    renderHook(() =>
      useConversationShortcuts({ onNew: vi.fn(), onSearch: vi.fn(), lastReply: () => null }),
    )
    await act(async () => {
      press('C')
    })
    expect(toast.info).toHaveBeenCalled()
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled()
  })

  describe('with a reply the host loads first', () => {
    class FakeClipboardItem {
      items: Record<string, Promise<Blob>>
      constructor(items: Record<string, Promise<Blob>>) {
        this.items = items
      }
    }

    afterEach(() => vi.unstubAllGlobals())

    const shortcuts = (lastReply: () => string | null | Promise<string | null>) =>
      renderHook(() => useConversationShortcuts({ onNew: vi.fn(), onSearch: vi.fn(), lastReply }))

    it('starts the write with the key press and copies the whole reply once it loads', async () => {
      vi.stubGlobal('ClipboardItem', FakeClipboardItem)
      const written: string[] = []
      const write = vi.fn(async (items: FakeClipboardItem[]) => {
        const blob = await items[0]?.items['text/plain']
        written.push((await blob?.text()) ?? '')
      })
      Object.assign(navigator, { clipboard: { write, writeText: vi.fn() } })
      let arrive: (text: string) => void = () => {}
      shortcuts(() => new Promise((r) => (arrive = r)))

      press('C')
      expect(write).toHaveBeenCalledTimes(1)
      expect(toast.success).not.toHaveBeenCalled()

      await act(async () => arrive('the whole reply'))
      expect(written).toEqual(['the whole reply'])
      expect(toast.success).toHaveBeenCalled()
    })

    it('waits for it and writes it where the clipboard takes no promise', async () => {
      shortcuts(() => Promise.resolve('the whole reply'))
      await act(async () => {
        press('C')
      })
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith('the whole reply')
      expect(toast.success).toHaveBeenCalled()
    })

    it('says the copy failed when the late write is refused', async () => {
      Object.assign(navigator, {
        clipboard: {
          writeText: vi.fn().mockRejectedValue(new DOMException('', 'NotAllowedError')),
        },
      })
      shortcuts(() => Promise.resolve('the whole reply'))
      await act(async () => {
        press('C')
      })
      expect(toast.error).toHaveBeenCalledWith("Couldn't copy to the clipboard")
      expect(toast.success).not.toHaveBeenCalled()
    })

    it('says there is nothing to copy when the reply turns out to have no text', async () => {
      shortcuts(() => Promise.resolve(null))
      await act(async () => {
        press('C')
      })
      expect(toast.info).toHaveBeenCalled()
      expect(toast.error).not.toHaveBeenCalled()
    })
  })

  it('does nothing while turned off', () => {
    const onNew = vi.fn()
    renderHook(() =>
      useConversationShortcuts({ enabled: false, onNew, onSearch: vi.fn(), lastReply: () => null }),
    )
    press('O')
    expect(onNew).not.toHaveBeenCalled()
  })
})
