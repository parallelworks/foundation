// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockCheckVisibility } from '../../test/visibility'
import type { ChatMessage as Message, MessagePart } from '../types'
import SessionView from './SessionView'

const chat = {
  adapter: { attachments: undefined },
  isStreaming: false,
  stopStreaming: vi.fn(),
  isThinking: false,
  streamingContent: '',
  streamingReasoning: '',
  streamingParts: [],
  thinkingStartTime: null,
}

vi.mock('../core/ChatProvider', () => ({
  useChat: () => chat,
  useChatStream: () => chat,
  useChatModelName: () => undefined,
  useChatAttachments: () => undefined,
}))

vi.mock('./ChatInput', () => ({
  __esModule: true,
  default: () => <div data-testid="composer" />,
}))

vi.mock('../ui/Markdown', () => ({
  __esModule: true,
  default: ({ children }: { children: string }) => <p>{children}</p>,
}))
vi.mock('../../components/Markdown', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMarkdownReady: () => true,
}))

class FakeHighlight {
  ranges: Range[]
  priority = 0
  constructor(...ranges: Range[]) {
    this.ranges = ranges
  }
}
const highlights = new Map<string, FakeHighlight>()

let restoreVisibility: () => void
beforeAll(() => {
  vi.stubGlobal('Highlight', FakeHighlight)
  vi.stubGlobal('CSS', { highlights })
  restoreVisibility = mockCheckVisibility()
})
afterAll(() => {
  vi.unstubAllGlobals()
  restoreVisibility()
})

// The ids of the rows the list draws out of sight to read them.
let readOutOfSight: string[] = []
let watch: MutationObserver | undefined
beforeEach(() => {
  highlights.clear()
  readOutOfSight = []
  watch = new MutationObserver((records) => {
    for (const r of records) {
      // Read and let go of in one commit, a row is gone by now: where it was added says where it was.
      if (!(r.target instanceof Element) || !r.target.closest('[inert]')) {
        continue
      }
      for (const node of r.addedNodes) {
        if (node instanceof HTMLElement && node.dataset['row']) {
          readOutOfSight.push(node.dataset['row'])
        }
      }
    }
  })
  watch.observe(document.body, { childList: true, subtree: true })
})
afterEach(() => {
  watch?.disconnect()
  vi.restoreAllMocks()
})

function Session(props: Partial<ComponentProps<typeof SessionView>>) {
  return <SessionView sessionKey="s1" messages={[]} onSend={vi.fn()} find {...props} />
}

function openFind() {
  fireEvent.keyDown(document, { key: 'f', ctrlKey: true })
  return screen.getByRole('textbox', { name: 'Find in conversation' })
}

const count = () => screen.getByTestId('transcript-find-count')
const current = () => highlights.get('transcript-find-current')?.ranges
const rowOfCurrent = () =>
  current()?.[0]?.startContainer.parentElement?.closest<HTMLElement>('[data-row]')?.dataset['row']

const notes = (n: number): MessagePart[] =>
  Array.from({ length: 99 }, (_, i) => ({ kind: 'text' as const, text: `note ${n}.${i}` }))
const reads = (turn: string): MessagePart[] =>
  [1, 2, 3].map((i) => ({
    kind: 'tool_call' as const,
    id: `${turn}-read-${i}`,
    name: 'ReadFile',
    args: JSON.stringify({ path: `src/${turn}-${i}.ts` }),
    status: 'ok' as const,
    result: `contents of ${turn} ${i}`,
  }))

// The list draws the last two turns; the first prompt and the turns after it are out of sight.
const long: Message[] = [
  { id: 'u1', role: 'user', content: 'Why does the login test hit a timeout?' },
  ...[0, 1, 2, 3].flatMap((n): Message[] => [
    { id: `q${n}`, role: 'user', content: `Step ${n}` },
    { id: `r${n}`, role: 'assistant', parts: notes(n) },
  ]),
]

// Two turns of three reads, which the view draws as "Read 3 files": the first out of sight.
const folded: Message[] = [
  { id: 'uA', role: 'user', content: 'Read the first package' },
  { id: 'aA', role: 'assistant', parts: reads('a') },
  { id: 'q0', role: 'user', content: 'Step 0' },
  { id: 'r0', role: 'assistant', parts: notes(0) },
  { id: 'q1', role: 'user', content: 'Step 1' },
  { id: 'r1', role: 'assistant', parts: notes(1) },
  { id: 'uB', role: 'user', content: 'Read the second package' },
  { id: 'aB', role: 'assistant', parts: reads('b') },
]

describe('SessionView find reading stored text', () => {
  it('reads nothing out of sight until there is a query to read for', async () => {
    render(<Session messages={long} findReadsStored />)

    const input = openFind()
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
    fireEvent.change(input, { target: { value: 'l' } })
    fireEvent.change(input, { target: { value: 'lo' } })
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)))

    expect(readOutOfSight).toEqual([])
  })

  it('draws out of sight only the messages whose stored text holds the query, and finds the match there', async () => {
    render(<Session messages={long} findReadsStored />)
    expect(screen.queryByText(/login test/)).not.toBeInTheDocument()

    fireEvent.change(openFind(), { target: { value: 'login' } })

    // Until the list has read the message that holds it, more may match.
    expect(count()).toHaveTextContent(/^$/)
    await waitFor(() => expect(count()).toHaveTextContent(/^1 of 1$/))
    expect(readOutOfSight).toEqual(['u1'])
    await waitFor(() => expect(current()?.map((r) => r.toString())).toEqual(['login']))
  })

  it('reads every message out of sight without it, as before', async () => {
    render(<Session messages={long} />)

    fireEvent.change(openFind(), { target: { value: 'login' } })

    await waitFor(() => expect(count()).toHaveTextContent(/^1 of 1$/))
    expect(readOutOfSight).toEqual(expect.arrayContaining(['u1', 'q0', 'r0', 'q1']))
  })

  it('counts what the view adds in the rows it draws, and not in those it reads out of sight', async () => {
    render(<Session messages={folded} foldEveryRun findReadsStored />)

    fireEvent.change(openFind(), { target: { value: 'Read 3 files' } })

    await waitFor(() => expect(count()).toHaveTextContent(/^1 of 1$/))
    expect(rowOfCurrent()).toBe('aB')
    expect(readOutOfSight).not.toContain('aA')
  })

  it('counts what the view adds in rows out of sight too without it', async () => {
    render(<Session messages={folded} foldEveryRun />)

    fireEvent.change(openFind(), { target: { value: 'Read 3 files' } })

    await waitFor(() => expect(count()).toHaveTextContent(/^\d of 2$/))
  })

  it('keeps the match the reader is on as a row drawn above it adds matches', async () => {
    const ROW = 200
    const original = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const list = this.parentElement
      const log = this.closest<HTMLElement>('[role="log"]')
      const top =
        list?.hasAttribute('data-transcript') && log
          ? [...list.children].indexOf(this) * ROW - log.scrollTop
          : 0
      return { top, bottom: top + ROW, left: 0, right: 800, width: 800, height: ROW } as DOMRect
    }
    try {
      render(<Session messages={folded} foldEveryRun findReadsStored />)
      const log = screen.getByRole('log')
      let at = 0
      const height = () => log.querySelectorAll('[data-transcript] > [data-row]').length * ROW
      const within = (y: number) => Math.max(0, Math.min(y, height() - 600))
      Object.defineProperty(log, 'clientHeight', { configurable: true, value: 600 })
      Object.defineProperty(log, 'scrollHeight', { configurable: true, get: height })
      Object.defineProperty(log, 'scrollTop', {
        configurable: true,
        get: () => within(at),
        set: (y: number) => {
          at = within(y)
        },
      })
      fireEvent.change(openFind(), { target: { value: 'Read 3 files' } })
      await waitFor(() => expect(count()).toHaveTextContent(/^1 of 1$/))
      await waitFor(() => expect(rowOfCurrent()).toBe('aB'))
      // Past the pause, where find goes to the match it shows.
      await act(() => new Promise((resolve) => setTimeout(resolve, 400)))
      const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')

      // Up to the top: the list draws the turns above, the first of three reads among them.
      for (let i = 0; i < 4; i++) {
        log.scrollTop = 0
        fireEvent.scroll(log)
      }
      expect(log.querySelector('[data-row="aA"]')).not.toBeNull()

      await waitFor(() => expect(count()).toHaveTextContent(/^2 of 2$/))
      expect(rowOfCurrent()).toBe('aB')
      expect(scrolled).not.toHaveBeenCalled()
      await act(() => new Promise((resolve) => setTimeout(resolve, 400)))
      expect(rowOfCurrent()).toBe('aB')
    } finally {
      HTMLElement.prototype.getBoundingClientRect = original
    }
  })
})
