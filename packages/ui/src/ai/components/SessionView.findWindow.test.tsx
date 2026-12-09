// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockCheckVisibility } from '../../test/visibility'
import type { ChatMessage as Message } from '../types'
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

// Each row is this tall, one under another; the view shows three.
const ROW = 200
const VIEW = 600

const isLog = (el: Element) => el.getAttribute('role') === 'log'
const rowsOf = (log: Element) => [...log.querySelectorAll('[data-transcript] > [data-row]')]
const scrolled = new WeakMap<Element, number>()

/** Where an element is in the view: a row by its place among those drawn, what is in a row as the
 *  row, the composer at the view's foot. */
function rectOf(el: Element): DOMRect {
  const box = (top: number, height: number) =>
    ({ top, bottom: top + height, left: 0, right: 800, width: 800, height }) as DOMRect
  const log = el.closest('[role="log"]')
  if (!log) {
    return box(0, 0)
  }
  if (el === log) {
    return box(0, VIEW)
  }
  if (el.closest('[data-composer-dock]')) {
    return box(VIEW, 0)
  }
  const at = scrolled.get(log) ?? 0
  const row = el.closest('[data-transcript] > [data-row]')
  if (row) {
    return box(rowsOf(log).indexOf(row) * ROW - at, ROW)
  }
  return box(-at, 0)
}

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
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  const height = (el: Element) => rowsOf(el).length * ROW
  const within = (el: Element, y: number) => Math.max(0, Math.min(y, height(el) - VIEW))
  Object.defineProperties(HTMLElement.prototype, {
    clientHeight: {
      configurable: true,
      get(this: HTMLElement) {
        return isLog(this) ? VIEW : 0
      },
    },
    scrollHeight: {
      configurable: true,
      get(this: HTMLElement) {
        return isLog(this) ? height(this) : 0
      },
    },
    scrollTop: {
      configurable: true,
      get(this: HTMLElement) {
        return isLog(this) ? within(this, scrolled.get(this) ?? 0) : 0
      },
      set(this: HTMLElement, y: number) {
        if (isLog(this)) {
          scrolled.set(this, within(this, y))
        }
      },
    },
    getBoundingClientRect: {
      configurable: true,
      value(this: HTMLElement) {
        return rectOf(this)
      },
    },
  })
  Range.prototype.getBoundingClientRect = function (this: Range) {
    const node = this.startContainer
    const el = node instanceof Element ? node : node.parentElement
    const rect = el ? rectOf(el) : rectOf(document.body)
    return this.collapsed ? ({ ...rect, bottom: rect.top, height: 0 } as DOMRect) : rect
  }
})
afterEach(() => {
  for (const key of ['clientHeight', 'scrollHeight', 'scrollTop', 'getBoundingClientRect']) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key]
  }
  delete (Range.prototype as Partial<Range>).getBoundingClientRect
  vi.useRealTimers()
})

/** Thirty turns of a prompt and a short reply, the last ten drawn as the list opens; `pelican` is in
 *  the prompts of those in `matching`. */
function session(matching: number[]): Message[] {
  return Array.from({ length: 30 }, (_, i): Message[] => {
    const n = i + 1
    return [
      { id: `u${n}`, role: 'user', content: matching.includes(n) ? `pelican ${n}` : `Step ${n}` },
      {
        id: `a${n}`,
        role: 'assistant',
        parts: Array.from({ length: 3 }, (_, k) => ({
          kind: 'text' as const,
          text: `note ${n}.${k}`,
        })),
      },
    ]
  }).flat()
}

/** Lets frames pass until the list has drawn and let go of all it means to. */
function frames() {
  for (let i = 0; i < 100 && vi.getTimerCount() > 0; i++) {
    act(() => {
      vi.advanceTimersToNextFrame()
    })
  }
}

const log = () => screen.getByRole('log')
const count = () => screen.getByTestId('transcript-find-count')

/** The current match as the reader sees it: its text, the turn it is in, and whether all of it is
 *  in the view above the composer. Null when no match is painted. */
function shown() {
  const range = highlights.get('transcript-find-current')?.ranges[0]
  if (!range || range.collapsed || !range.startContainer.isConnected) {
    return null
  }
  const { top, bottom } = range.getBoundingClientRect()
  const row = range.startContainer.parentElement?.closest<HTMLElement>('[data-row]')
  return { text: range.toString(), turn: row?.dataset['row'], inView: top >= 0 && bottom <= VIEW }
}

/** Opens find on `pelican`, which the prompts of the turns `matching` hold, by default 24, 26 and
 *  30, once every turn is read and find has gone to the match in view, in the last turn. */
async function findPelican(matching = [24, 26, 30]) {
  render(<SessionView sessionKey="s1" messages={session(matching)} onSend={vi.fn()} find />)
  frames()
  fireEvent.keyDown(document, { key: 'f', ctrlKey: true })
  const input = screen.getByRole('textbox', { name: 'Find in conversation' })
  fireEvent.change(input, { target: { value: 'pelican' } })
  const all = new RegExp(`^${matching.length} of ${matching.length}$`)
  await waitFor(() => expect(count()).toHaveTextContent(all))
  await waitFor(() => expect(shown()).toEqual({ text: 'pelican', turn: 'u30', inView: true }))
  frames()
  return input
}

const enter = (input: HTMLElement, shiftKey = false) =>
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey, bubbles: true }))

/** Lets find search again, as it does a moment after the transcript changes. */
async function findAgain() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 250)))
  frames()
}

describe('SessionView find stepping as the list draws and lets go of turns', () => {
  it('steps to a match in a turn the list let go of since find last searched, drawing it again', async () => {
    const input = await findPelican()
    act(() => enter(input, true))
    frames()
    expect(shown()).toEqual({ text: 'pelican', turn: 'u26', inView: true })

    // The reader scrolls up to the top of what is drawn: the list draws the turns above and lets
    // go of those far below, turn 30 among them. Enter comes before find searches again.
    log().scrollTop = 0
    fireEvent.scroll(log())
    frames()
    expect(screen.queryByText('pelican 30')).not.toBeInTheDocument()
    act(() => enter(input))
    frames()
    // The step shows its match once the turn is drawn again, before find searches again.
    await act(() => Promise.resolve())

    expect(shown()).toEqual({ text: 'pelican', turn: 'u30', inView: true })
    // The turns the step let go of are read again, and find counts every match once more.
    await waitFor(() => expect(count()).toHaveTextContent(/^3 of 3$/))
    frames()
    expect(shown()).toEqual({ text: 'pelican', turn: 'u30', inView: true })
  })

  it('keeps a match in view that it steps to as the list draws the turns above', async () => {
    const input = await findPelican()

    // In one frame the reader scrolls to the top of what is drawn, and the list asks for the turns
    // above; before it draws them, Enter wraps round to the first match, below the view.
    act(() => {
      log().scrollTop = 0
      log().dispatchEvent(new Event('scroll'))
      enter(input)
    })
    frames()

    expect(count()).toHaveTextContent(/^1 of 3$/)
    expect(shown()).toEqual({ text: 'pelican', turn: 'u24', inView: true })
    await findAgain()
    expect(shown()).toEqual({ text: 'pelican', turn: 'u24', inView: true })
  })

  it('keeps the turn of a match it steps to in the frame the list lets go of it', async () => {
    const input = await findPelican()
    act(() => enter(input, true))
    frames()
    log().scrollTop = 0
    fireEvent.scroll(log())
    expect(screen.getByText('pelican 30')).toBeInTheDocument()

    // The next frame lets go of the turns far below, turn 30 among them; Enter lands on its match
    // before the list draws that.
    act(() => {
      vi.advanceTimersToNextFrame()
      enter(input)
    })
    frames()

    expect(count()).toHaveTextContent(/^3 of 3$/)
    expect(shown()).toEqual({ text: 'pelican', turn: 'u30', inView: true })
    await findAgain()
    expect(shown()).toEqual({ text: 'pelican', turn: 'u30', inView: true })
  })

  it('keeps the turn of a match it steps back to in the frame the list lets go of it', async () => {
    const input = await findPelican([21, 30])
    expect(screen.getByText('pelican 21')).toBeInTheDocument()

    // The list lets go of the turns far above, turn 21 among them; Shift+Enter lands on its match
    // before the list draws that.
    act(() => {
      log().dispatchEvent(new Event('scroll'))
      enter(input, true)
    })
    frames()

    expect(count()).toHaveTextContent(/^1 of 2$/)
    expect(shown()).toEqual({ text: 'pelican', turn: 'u21', inView: true })
    await findAgain()
    expect(shown()).toEqual({ text: 'pelican', turn: 'u21', inView: true })
  })
})
