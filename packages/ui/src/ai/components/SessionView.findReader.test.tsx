// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

// What the stylesheet does to a folded run's mark: it keeps its place but doesn't show.
const invisible = document.createElement('style')
invisible.textContent = '.invisible { visibility: hidden }'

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
beforeEach(() => {
  highlights.clear()
  document.head.append(invisible)
})
afterEach(() => {
  invisible.remove()
})

/** A turn as an agent works one: it says what it will do, thinks, runs a few commands whose
 *  output names the drain, and sums up. Every run of calls folds. */
function turn(n: number): Message[] {
  const call = (i: number): MessagePart => ({
    kind: 'tool_call',
    id: `call-${n}-${i}`,
    name: i % 2 ? 'Bash' : 'ReadFile',
    args: JSON.stringify(i % 2 ? { command: `go test ./drain/${n}` } : { path: `drain${n}.go` }),
    status: 'ok',
    result: `drain ${n}.${i} holds\nExit code: 0`,
  })
  return [
    { id: `ask-${n}`, role: 'user', content: `Why does the drain in shard ${n} hang?` },
    {
      id: `work-${n}`,
      role: 'assistant',
      parts: [
        { kind: 'text', text: `Reading the drain for shard ${n}.` },
        { kind: 'reasoning', text: `The drain waits on the listener in shard ${n}.` },
        call(0),
        call(1),
        call(2),
        { kind: 'text', text: `Shard ${n} drains once the listener closes.` },
      ],
    },
  ]
}

const session = (turns: number) => Array.from({ length: turns }, (_, n) => turn(n)).flat()

function openFind() {
  fireEvent.keyDown(document, { key: 'f', ctrlKey: true })
  return screen.getByRole('textbox', { name: 'Find in conversation' })
}

const count = () => screen.getByTestId('transcript-find-count')
const current = () => highlights.get('transcript-find-current')?.ranges?.[0]
const drawnRows = () => document.querySelectorAll('[data-transcript] [data-row]').length

/** Every match find steps through, by the row it is in and its text, once it has read every
 *  message: the count says how many with no `+`. */
async function matches(messages: Message[], query: string): Promise<string[]> {
  render(<SessionView sessionKey="s" messages={messages} onSend={vi.fn()} foldEveryRun find />)
  const input = openFind()
  fireEvent.change(input, { target: { value: query } })
  await waitFor(() => expect(count()).toHaveTextContent(/^(\d+ of \d+|No results)$/), {
    timeout: 5000,
  })
  const total = Number(/of (\d+)/.exec(count().textContent ?? '')?.[1] ?? 0)
  const found: string[] = []
  // Find starts from the view, so each match is kept at its place among all of them.
  for (let i = 0; i < total; i++) {
    const at = Number(/^(\d+) of/.exec(count().textContent ?? '')?.[1])
    if (i > 0) {
      fireEvent.keyDown(input, { key: 'Enter' })
    }
    const next = (at % total) + 1
    await waitFor(() => expect(count()).toHaveTextContent(`${i > 0 ? next : at} of ${total}`))
    await waitFor(() => expect(current()).toBeDefined())
    const range = current() as Range
    const row = range.startContainer.parentElement?.closest<HTMLElement>('[data-row]')
    found[Number(/^(\d+) of/.exec(count().textContent ?? '')?.[1]) - 1] =
      `${row?.dataset['row']} ${range.toString()}`
  }
  cleanup()
  highlights.clear()
  return found
}

describe('SessionView find in what the list reads out of sight', () => {
  it('finds what each turn shows drawn on screen, in the same order, and no more', async () => {
    const messages = session(30)
    render(<SessionView sessionKey="s" messages={messages} onSend={vi.fn()} foldEveryRun find />)
    // Most turns are read out of sight, not drawn.
    expect(drawnRows()).toBeLessThan(messages.length / 2)
    cleanup()

    for (const query of ['drain', 'listener closes', 'shard 2']) {
      const alone: string[] = []
      for (let n = 0; n < 30; n++) {
        alone.push(...(await matches(turn(n), query)))
      }
      expect(alone.length).toBeGreaterThan(0)
      expect(await matches(messages, query)).toEqual(alone)
    }
  }, 60_000)

  it("leaves out a folded run's mark, which keeps its place but doesn't show", async () => {
    const messages = session(30)
    expect(await matches(messages, '●')).toEqual([])

    // The mark is there: shown, it is found once in each turn's folded run.
    invisible.remove()
    const shown = await matches(messages, '●')
    expect(shown).toHaveLength(30)
  }, 30_000)

  it('reads every message it does not draw before saying how many match', async () => {
    const messages = session(30)
    render(<SessionView sessionKey="s" messages={messages} onSend={vi.fn()} foldEveryRun find />)
    fireEvent.change(openFind(), { target: { value: 'drain' } })

    expect(count()).not.toHaveTextContent(/^\d+ of \d+$/)
    await waitFor(() => expect(count()).toHaveTextContent(/^\d+ of \d+\+$/))
    await waitFor(() => expect(count()).toHaveTextContent(/^\d+ of \d+$/), { timeout: 5000 })
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(count()).toHaveTextContent(/^\d+ of \d+$/)
  })
})
