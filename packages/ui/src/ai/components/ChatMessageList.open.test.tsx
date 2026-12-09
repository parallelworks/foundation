// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { type ComponentProps, createRef, Profiler } from 'react'
import type { useChat, useChatStream } from '../core/ChatProvider'
import { createTextIndex } from '../core/textIndex'
import type { ChatMessage as Message } from '../types'
import ChatMessageList, { type ChatMessageListHandle } from './ChatMessageList'

type ChatState = ReturnType<typeof useChat> & ReturnType<typeof useChatStream>

const mockChat = {
  adapter: { attachments: undefined },
  isStreaming: false,
  isThinking: false,
  streamingContent: '',
  streamingReasoning: '',
  streamingParts: [],
  thinkingStartTime: null,
} as unknown as ChatState

vi.mock('../core/ChatProvider', () => ({
  useChat: () => mockChat,
  useChatStream: () => mockChat,
}))

// Every message a row was drawn for, let go of since or not.
const rows = vi.hoisted(() => ({ drawn: new Set<string>() }))

vi.mock('./ChatMessage', () => ({
  __esModule: true,
  default: ({ message }: { message: Message }) => {
    rows.drawn.add(message.id)
    return (
      <div data-testid="chat-message" data-id={message.id}>
        {message.content}
      </div>
    )
  },
}))

// The view is this tall from the moment the list mounts, and each row this tall unless a test
// says otherwise, one under another from the top of the list.
const VIEW = 600
const ROW = 200
let heightOf: (id: string) => number = () => ROW

/** A turn whose reply made `calls` tool calls. */
function turn(n: number, calls = 32): Message[] {
  return [
    { id: `u${n}`, role: 'user', content: `Question ${n}` },
    {
      id: `a${n}`,
      role: 'assistant',
      parts: Array.from({ length: calls }, (_, i) => ({
        kind: 'tool_call' as const,
        id: `call-${n}-${i}`,
        name: 'ReadFile',
        args: '{}',
        status: 'ok' as const,
      })),
    },
  ]
}

function turns(from: number, to: number): Message[] {
  return Array.from({ length: to - from + 1 }, (_, i) => turn(from + i)).flat()
}

const ids = (messages: Message[]) => messages.map((m) => m.id)
const slices = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => (from + i === 0 ? 'a1' : `a1::${from + i}`))

const drawnIds = () => screen.queryAllByTestId('chat-message').map((el) => el.dataset['id'] ?? '')

/** The rows of the transcript, the reply being written among them, one under another. */
function rowsOf(log: Element): HTMLElement[] {
  return [...(log.querySelector('[data-transcript]')?.children ?? [])].filter(
    (el): el is HTMLElement => !!el.querySelector('[data-testid="chat-message"]'),
  )
}

const idOf = (row: HTMLElement) =>
  row.querySelector<HTMLElement>('[data-testid="chat-message"]')?.dataset['id'] ?? ''

const contentHeight = (log: Element) =>
  rowsOf(log).reduce((sum, row) => sum + heightOf(idOf(row)), 0)

/** Where a row's top is against the view's. */
function topOf(id: string): number {
  const row = screen.getAllByTestId('chat-message').find((el) => el.dataset['id'] === id)
  if (!row?.parentElement) {
    throw new Error(`${id} is not drawn`)
  }
  return row.parentElement.getBoundingClientRect().top
}

function nextFrame() {
  act(() => {
    vi.advanceTimersToNextFrame()
  })
}

/** Lets frames pass until the list has drawn and let go of all it means to, a step a frame. */
function settle() {
  for (let i = 0; i < 100 && vi.getTimerCount() > 0; i++) {
    nextFrame()
  }
}

const isLog = (el: Element) => el.getAttribute('role') === 'log'
const maxScroll = (log: Element) => Math.max(0, contentHeight(log) - VIEW)
const atEnd = (log: HTMLElement) => log.scrollTop === maxScroll(log)

let restore: () => void
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  rows.drawn.clear()
  heightOf = () => ROW
  // The log is laid out as a browser lays it out from its first frame: as tall as the view, or the
  // rows when they are taller, and its position kept within them.
  const positions = new WeakMap<Element, number>()
  const within = (log: Element, y: number) => Math.max(0, Math.min(y, maxScroll(log)))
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
        return isLog(this) ? Math.max(VIEW, contentHeight(this)) : 0
      },
    },
    scrollTop: {
      configurable: true,
      get(this: HTMLElement) {
        const at = within(this, positions.get(this) ?? 0)
        positions.set(this, at)
        return at
      },
      set(this: HTMLElement, y: number) {
        positions.set(this, within(this, y))
      },
    },
  })
  const original = HTMLElement.prototype.getBoundingClientRect
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const log = this.closest<HTMLElement>('[role="log"]')
    const list = log ? rowsOf(log) : []
    const at = list.indexOf(this)
    if (!log || at < 0) {
      const height = log && isLog(this) ? VIEW : 0
      return { top: 0, bottom: height, left: 0, right: 800, width: 800, height } as DOMRect
    }
    const above = list.slice(0, at).reduce((sum, row) => sum + heightOf(idOf(row)), 0)
    const top = above - log.scrollTop
    const height = heightOf(idOf(this))
    return { top, bottom: top + height, left: 0, right: 800, width: 800, height } as DOMRect
  }
  restore = () => {
    HTMLElement.prototype.getBoundingClientRect = original
    for (const key of ['clientHeight', 'scrollHeight', 'scrollTop']) {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key]
    }
  }
})
afterEach(() => {
  restore()
  vi.useRealTimers()
})

type ListProps = Partial<ComponentProps<typeof ChatMessageList>>

/** Mounts the list and records what each commit drew, letting no frame pass. */
function openList(messages: Message[], props: ListProps = {}) {
  const ref = createRef<ChatMessageListHandle>()
  const commits: string[][] = []
  const list = (next: Message[], nextProps: ListProps) => (
    <Profiler id="list" onRender={() => commits.push(drawnIds())}>
      <ChatMessageList ref={ref} messages={next} allMessages={next} {...nextProps} />
    </Profiler>
  )
  const result = render(list(messages, props))
  return {
    log: screen.getByRole('log'),
    ref,
    commits,
    rerender: (next: Message[], nextProps: ListProps = props) =>
      result.rerender(list(next, nextProps)),
  }
}

// A turn of 300 calls: twelve slices of 25 (a1 and a1::1 to a1::11). The list opens on the last
// four, a1::8 to a1::11.
const longTurn = turn(1, 300)

describe('ChatMessageList opening a long conversation', () => {
  it('first draws a step of the end, then steps above it until they fill the view, before the first paint', () => {
    const { log, commits } = openList(turns(1, 40))

    // A step: the last turn, 33 parts, where the window it opens on is three turns.
    expect(commits[0]).toEqual(ids(turn(40)))
    // Its 400px leave the 600px view part empty, so the turn above is drawn at once.
    expect(drawnIds()).toEqual(ids(turns(39, 40)))
    expect(atEnd(log)).toBe(true)
    expect(topOf('a40')).toBe(VIEW - ROW)
  })

  it('draws a step a frame above what it showed first, until it holds the window it opens on, then goes on as before', () => {
    heightOf = (id) => (id.startsWith('a1') ? 2 * ROW : ROW)
    const { log, commits } = openList(longTurn)
    expect(commits[0]).toEqual(slices(11, 11))
    expect(drawnIds()).toEqual(slices(10, 11))

    nextFrame()
    expect(drawnIds()).toEqual(slices(9, 11))
    nextFrame()
    expect(drawnIds()).toEqual(slices(8, 11))
    // From here on as before: steps until two screens are drawn above the view.
    settle()
    expect(drawnIds()).toEqual(slices(7, 11))
    expect(atEnd(log)).toBe(true)
  })

  it('keeps the end where it is as each step is drawn above it', () => {
    heightOf = (id) => (id.startsWith('a1') ? 2 * ROW : ROW)
    const { log } = openList(longTurn)
    const bottom = topOf('a1::11') + 2 * ROW
    expect(bottom).toBe(VIEW)

    for (let i = 0; i < 4; i++) {
      nextFrame()
      expect(topOf('a1::11')).toBe(VIEW - 2 * ROW)
      expect(atEnd(log)).toBe(true)
    }
    expect(drawnIds()).toEqual(slices(7, 11))
  })

  it('keeps the row in view where it is when the reader scrolls up before the rows above are drawn', () => {
    heightOf = (id) => (id.startsWith('a1') ? 2 * ROW : ROW)
    const { log } = openList(longTurn)

    // The reader reaches the top of what is drawn, and a frame comes before the list hears of it.
    log.scrollTop = 0
    expect(topOf('a1::10')).toBe(0)
    nextFrame()
    expect(drawnIds()).toEqual(slices(9, 11))
    expect(topOf('a1::10')).toBe(0)

    // Hearing of it, the list draws above as the reader nears the top, the row staying put.
    fireEvent.wheel(log, { deltaY: -200 })
    fireEvent.scroll(log)
    for (let i = 0; i < 6; i++) {
      nextFrame()
      expect(topOf('a1::10')).toBe(0)
    }
    expect(log.scrollTop).toBeGreaterThan(VIEW * 2)
  })

  it('follows the end as a reply streams in while the rows above are drawn', () => {
    heightOf = (id) => (id === 'streaming' ? ROW : id.startsWith('a1') ? 2 * ROW : ROW)
    const streaming = (lines: number): Message => ({
      id: 'streaming',
      role: 'assistant',
      content: Array.from({ length: lines }, (_, i) => `line ${i}`).join('\n'),
    })
    const { log, rerender } = openList(longTurn, { streamingMessage: streaming(1) })
    expect(atEnd(log)).toBe(true)

    for (let lines = 2; lines < 6; lines++) {
      heightOf = (id) => (id === 'streaming' ? lines * ROW : id.startsWith('a1') ? 2 * ROW : ROW)
      rerender(longTurn, { streamingMessage: streaming(lines) })
      expect(atEnd(log)).toBe(true)
      nextFrame()
      expect(atEnd(log)).toBe(true)
      expect(topOf('streaming')).toBe(VIEW - lines * ROW)
    }
    expect(drawnIds()).toEqual([...slices(8, 11), 'streaming'])
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument()
  })

  it('opens at a message the host reveals as it opens, and stays there', () => {
    const { log, ref } = openList(turns(1, 40))

    act(() => {
      void ref.current?.reveal('u30')
    })
    expect(topOf('u30')).toBe(0)

    settle()
    expect(topOf('u30')).toBe(0)
    expect(drawnIds()).toContain('a30')
    expect(drawnIds()).not.toContain('a40')
    expect(atEnd(log)).toBe(false)
  })

  it('opens on a step of the end again once the turn the host revealed is no longer given', () => {
    const { ref, rerender } = openList(turns(1, 40))
    act(() => {
      void ref.current?.reveal('u10')
    })
    nextFrame()

    // The host now gives the end alone, as after its history is rewritten.
    rerender(turns(30, 40))

    expect(drawnIds()).toEqual(ids(turns(38, 40)))
  })

  it('draws no row of the window it opens on that it would let go of as soon as drawn', () => {
    // A slice is two and a half screens tall: the window's first slice lies past what it keeps.
    heightOf = (id) => (id.startsWith('a1') ? 2.5 * VIEW : ROW)
    openList(longTurn)

    settle()
    expect(drawnIds()).toEqual(slices(9, 11))
    expect([...rows.drawn].sort()).toEqual(slices(9, 11).sort())
  })

  it('draws the window it opens on at once on a jump to the latest before it is filled', () => {
    heightOf = (id) => (id.startsWith('a1') ? 2 * ROW : ROW)
    const { ref } = openList(longTurn)
    // The reader leaves the end, then jumps back, before a frame draws a step above.
    fireEvent.wheel(screen.getByRole('log'), { deltaY: -200 })

    act(() => ref.current?.jumpToLatest())
    expect(drawnIds()).toEqual(slices(8, 11))
  })

  it('opens the next conversation on a step of its end too', () => {
    const { rerender, commits } = openList(turns(1, 40))
    settle()

    rerender([])
    commits.length = 0
    rerender(turns(1, 40))
    expect(commits.find((drawn) => drawn.length > 0)).toEqual(ids(turn(40)))
  })
})

describe('ChatMessageList letting go of rows', () => {
  it('reads a row it lets go of once, however often it is asked to before the row goes', () => {
    const textIndex = createTextIndex()
    const set = vi.spyOn(textIndex, 'set')
    const conversation = turns(1, 40)
    const { log, rerender } = openList(conversation, { whole: true, textIndex })
    log.scrollTop = maxScroll(log)
    settle()
    rerender(conversation, { textIndex })
    expect(drawnIds()).toEqual(ids(conversation))

    // The scroll is heard twice before the list draws what it let go of, as a browser's scroll
    // event, frame and resize observer can each be before React draws.
    act(() => {
      log.dispatchEvent(new Event('scroll'))
      log.dispatchEvent(new Event('scroll'))
    })

    expect(drawnIds()).not.toContain('u1')
    const reads = set.mock.calls.map(([message]) => message.id)
    expect(reads).toContain('a1')
    expect(reads).toEqual([...new Set(reads)])
  })

  it('keeps the place the reader scrolls to while the rows it lets go of wait to go', () => {
    const conversation = turns(1, 40)
    const { log, rerender } = openList(conversation, { whole: true })
    log.scrollTop = maxScroll(log) - 5 * ROW
    settle()
    rerender(conversation, {})

    let shown = ''
    let top = 0
    act(() => {
      log.dispatchEvent(new Event('scroll'))
      // The reader scrolls on before the list draws what it let go of.
      log.scrollTop += ROW + 50
      log.dispatchEvent(new Event('scroll'))
      const row = rowsOf(log).find((r) => r.getBoundingClientRect().bottom > 0)
      shown = row ? idOf(row) : ''
      top = topOf(shown)
    })

    expect(drawnIds()).not.toContain('u1')
    expect(topOf(shown)).toBe(top)
  })
})

describe('ChatMessageList opening a short conversation', () => {
  it('draws one that fits in the window it opens on in one commit, as before', () => {
    const { commits } = openList(turns(1, 2))

    expect(commits[0]).toEqual(ids(turns(1, 2)))
    expect(new Set(commits.map((drawn) => drawn.join()))).toEqual(
      new Set([ids(turns(1, 2)).join()]),
    )
  })

  it('draws every message of a long one in one commit while whole', () => {
    const { commits } = openList(turns(1, 40), { whole: true })

    expect(commits[0]).toEqual(ids(turns(1, 40)))
    settle()
    expect(drawnIds()).toEqual(ids(turns(1, 40)))
  })
})
