// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { type ComponentProps, createRef } from 'react'
import type { useChat, useChatStream } from '../core/ChatProvider'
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

vi.mock('./ChatMessage', () => ({
  __esModule: true,
  default: ({ message }: { message: Message }) => (
    <div data-testid="chat-message" data-id={message.id}>
      {message.content}
    </div>
  ),
}))

// Each row is this tall, one under another from the top of the list.
const ROW = 200
const VIEW = 600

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

const drawnIds = () => screen.getAllByTestId('chat-message').map((el) => el.dataset['id'] ?? '')

/** Where a row's top is against the view's. */
function topOf(id: string): number {
  const row = screen.getAllByTestId('chat-message').find((el) => el.dataset['id'] === id)
  if (!row?.parentElement) {
    throw new Error(`${id} is not drawn`)
  }
  return row.parentElement.getBoundingClientRect().top
}

let restoreRect: () => void
beforeEach(() => {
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
  restoreRect = () => {
    HTMLElement.prototype.getBoundingClientRect = original
  }
})
afterEach(() => restoreRect())

type ListProps = Partial<ComponentProps<typeof ChatMessageList>>

function renderList(messages: Message[], props: ListProps = {}) {
  const ref = createRef<ChatMessageListHandle>()
  const list = (next: Message[], nextProps: ListProps) => (
    <ChatMessageList ref={ref} messages={next} allMessages={next} {...nextProps} />
  )
  const result = render(list(messages, props))
  const log = screen.getByRole('log')
  return {
    log,
    ref,
    rerender: (next: Message[], nextProps: ListProps = props) =>
      result.rerender(list(next, nextProps)),
  }
}

/** Lays the list out in a view VIEW tall, as tall as the rows it draws at any moment and kept
 *  within them as a browser keeps it, scrolled to `top`, and tells it so. */
function scrollWithin(log: HTMLElement, top: number) {
  if (!Object.hasOwn(log, 'scrollHeight')) {
    let at = 0
    const height = () => log.querySelectorAll('[data-row]').length * ROW
    const within = (y: number) => Math.max(0, Math.min(y, height() - VIEW))
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: VIEW })
    Object.defineProperty(log, 'scrollHeight', { configurable: true, get: height })
    Object.defineProperty(log, 'scrollTop', {
      configurable: true,
      get: () => within(at),
      set: (y: number) => {
        at = within(y)
      },
    })
  }
  log.scrollTop = top
  fireEvent.scroll(log)
}

/** Lays the list out in a view VIEW tall, scrolled to `top`, and tells it so. */
function scrollTo(log: HTMLElement, top: number) {
  const height = log.querySelectorAll('[data-row]').length * ROW
  Object.defineProperty(log, 'clientHeight', { configurable: true, value: VIEW })
  Object.defineProperty(log, 'scrollHeight', { configurable: true, value: height })
  log.scrollTop = top
  fireEvent.scroll(log)
}

// A turn of 2,000 calls, forty slices of fifty (a1 and a1::1 to a1::39), and a short one after it.
const long = [...turn(1, 2000), ...turn(2)]

describe('ChatMessageList with a reply too long to draw whole', () => {
  it('draws only the end of the reply, a slice at a time, without its prompt', () => {
    renderList(turn(1, 600))

    expect(drawnIds()).toEqual(['a1::10', 'a1::11'])
  })

  it('draws the slices above as the reader nears the top, leaving what they read in place', () => {
    const { log } = renderList(turn(1, 600))
    scrollTo(log, 100)

    // Slices, not the prompt: two screens of them above the view.
    expect(drawnIds()[0]).toMatch(/^a1::\d+$/)
    expect(drawnIds().length).toBeLessThan(12)
    expect(log.scrollTop).toBeGreaterThan(VIEW * 2)
    // a1::10 was 100px above the view's top and still is.
    expect(topOf('a1::10')).toBe(-100)
  })

  it('reaches the prompt on the way up, letting go of the slices far below, and draws them again on the way down', () => {
    const { log } = renderList(long)

    for (let i = 0; i < 40 && drawnIds()[0] !== 'u1'; i++) {
      scrollWithin(log, 0)
    }

    expect(drawnIds()[0]).toBe('u1')
    expect(drawnIds()).not.toContain('a1::39')
    expect(drawnIds().length).toBeLessThan(30)
    for (let i = 0; i < 40 && drawnIds().at(-1) !== 'a2'; i++) {
      scrollWithin(log, log.scrollHeight - VIEW)
    }
    expect(drawnIds().at(-1)).toBe('a2')
    expect(drawnIds()).not.toContain('u1')
  })

  it('draws a reply from its first slice when asked to show it, and its end on the way back', async () => {
    const { log, ref } = renderList(long)

    let revealed: Promise<void> | undefined
    act(() => {
      revealed = ref.current?.reveal('a1')
    })
    await revealed
    // From its prompt, which opens the turn its first slice is in.
    expect(drawnIds().slice(0, 2)).toEqual(['u1', 'a1'])
    expect(drawnIds()).not.toContain('a2')
    expect(topOf('a1')).toBe(0)

    act(() => ref.current?.jumpToLatest())
    expect(drawnIds().at(-1)).toBe('a2')
    expect(drawnIds()).not.toContain('a1')
    expect(log.scrollTop).toBe(log.scrollHeight)
  })

  it('keeps following the end as a reply streams in under a long one', () => {
    const streaming = (content: string): Message => ({
      id: 'streaming',
      role: 'assistant',
      content,
    })
    const { log, rerender } = renderList(turn(1, 600), { streamingMessage: streaming('Reading') })
    scrollWithin(log, log.scrollHeight)

    rerender(turn(1, 600), { streamingMessage: streaming('Reading the rest of the package') })

    expect(drawnIds().at(-1)).toBe('streaming')
    expect(log.scrollTop).toBe(Math.max(0, log.scrollHeight - VIEW))
  })
})
