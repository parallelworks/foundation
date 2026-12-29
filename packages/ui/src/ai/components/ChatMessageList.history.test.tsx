// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import type { useChat, useChatStream } from '../core/ChatProvider'
import type { ChatMessage as Message } from '../types'
import ChatMessageList from './ChatMessageList'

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

// A row is ROW tall, one whose message's id names it tall is TALL, and the
// row shown while a page loads is LOADING, as the stylesheet draws them.
const ROW = 200
const TALL = 1500
const LOADING = 48
const VIEW = 600

function heightOf(el: Element): number {
  if (el.getAttribute('role') === 'status') {
    return LOADING
  }
  const id = el.querySelector<HTMLElement>('[data-testid="chat-message"]')?.dataset['id'] ?? ''
  if (id === 'streaming') {
    return 4 * VIEW
  }
  return id.includes('tall') ? TALL : ROW
}

function contentHeight(log: Element): number {
  return [...(log.querySelector('[data-transcript]')?.children ?? [])].reduce(
    (sum, el) => sum + heightOf(el),
    0,
  )
}

// Lays every log out VIEW tall around the rows it holds, its position kept
// within them as a browser keeps it, from its first frame on.
const positions = new WeakMap<Element, number>()
const isLog = (el: Element) => el.getAttribute('role') === 'log'
const within = (el: Element, y: number) => Math.max(0, Math.min(y, contentHeight(el) - VIEW))
let restoreLayout: () => void
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  const original = HTMLElement.prototype.getBoundingClientRect
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (isLog(this)) {
      return { top: 0, bottom: VIEW, left: 0, right: 800, width: 800, height: VIEW } as DOMRect
    }
    const log = this.closest<HTMLElement>('[role="log"]')
    const list = this.parentElement
    if (!log || !list?.hasAttribute('data-transcript')) {
      return original.call(this)
    }
    let top = -log.scrollTop
    for (const sibling of list.children) {
      if (sibling === this) {
        break
      }
      top += heightOf(sibling)
    }
    const height = heightOf(this)
    return { top, bottom: top + height, left: 0, right: 800, width: 800, height } as DOMRect
  }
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
        return isLog(this) ? Math.max(contentHeight(this), VIEW) : 0
      },
    },
    scrollTop: {
      configurable: true,
      get(this: HTMLElement) {
        return isLog(this) ? within(this, positions.get(this) ?? 0) : 0
      },
      set(this: HTMLElement, y: number) {
        positions.set(this, within(this, y))
      },
    },
  })
  restoreLayout = () => {
    HTMLElement.prototype.getBoundingClientRect = original
    for (const key of ['clientHeight', 'scrollHeight', 'scrollTop']) {
      Reflect.deleteProperty(HTMLElement.prototype, key)
    }
  }
})
afterEach(() => {
  restoreLayout()
  vi.useRealTimers()
})

/** Lets frames pass until the list has drawn and let go of all it means to, a step a frame. */
function settle() {
  for (let i = 0; i < 100 && vi.getTimerCount() > 0; i++) {
    act(() => {
      vi.advanceTimersToNextFrame()
    })
  }
}

function scrollWithin(log: HTMLElement, top: number) {
  log.scrollTop = top
  fireEvent.scroll(log)
  settle()
}

/** A turn with a reply of a few calls, so the list draws a few turns at a time. */
function turn(n: number, id = `${n}`): Message[] {
  return [
    { id: `u${id}`, role: 'user', content: `Question ${n}` },
    {
      id: `a${id}`,
      role: 'assistant',
      parts: Array.from({ length: 32 }, (_, i) => ({
        kind: 'tool_call' as const,
        id: `call-${id}-${i}`,
        name: 'ReadFile',
        args: '{}',
        status: 'ok' as const,
      })),
    },
  ]
}

function turns(from: number, to: number, id = (n: number) => `${n}`): Message[] {
  return Array.from({ length: to - from + 1 }, (_, i) => turn(from + i, id(from + i))).flat()
}

function drawnIds(): string[] {
  return screen.getAllByTestId('chat-message').map((el) => el.dataset['id'] ?? '')
}

function rowTop(id: string): number {
  const row = screen.getAllByTestId('chat-message').find((el) => el.dataset['id'] === id)
  if (!row?.parentElement) {
    throw new Error(`${id} is not drawn`)
  }
  return row.parentElement.getBoundingClientRect().top
}

type ListProps = Partial<ComponentProps<typeof ChatMessageList>>

function renderList(messages: Message[], props: ListProps = {}) {
  const list = (next: Message[], nextProps: ListProps) => (
    <ChatMessageList messages={next} allMessages={next} {...nextProps} />
  )
  const result = render(list(messages, props))
  // The list has been open a while: no frame it asked for at mount is still to come.
  settle()
  const rerender = (next: Message[], nextProps: ListProps = props) => {
    result.rerender(list(next, nextProps))
    settle()
  }
  return { log: screen.getByRole('log'), rerender }
}

describe('ChatMessageList asking for earlier messages', () => {
  it.each(['streamingStore', 'streamingMessage'])(
    'asks above a reply given as its %s alone, and keeps the reader in place as the page arrives',
    (mode) => {
      const reply: Message = { id: 'streaming', role: 'assistant', content: 'Still working.' }
      const stream =
        mode === 'streamingStore'
          ? { streamingStore: { subscribe: () => () => {}, getSnapshot: () => reply } }
          : { streamingMessage: reply }
      const onReachStart = vi.fn()
      const props = { ...stream, isStreaming: true, onReachStart }
      const { log, rerender } = renderList([], props)
      expect(log.scrollTop).toBe(log.scrollHeight - VIEW)
      expect(onReachStart).not.toHaveBeenCalled()
      scrollWithin(log, 0)
      scrollWithin(log, 0)
      expect(onReachStart).toHaveBeenCalledTimes(1)

      rerender([], { ...props, loadingStart: true })
      expect(log.scrollTop).toBe(0)
      expect(screen.getByRole('status', { name: 'Loading earlier messages' })).toHaveTextContent(
        'Loading earlier messages',
      )
      scrollWithin(log, 100)
      const top = rowTop(reply.id)
      rerender(turns(1, 2), { ...stream, isStreaming: true })
      expect(screen.queryByRole('status', { name: 'Loading earlier messages' })).toBeNull()
      expect(rowTop(reply.id)).toBe(top)
      scrollWithin(log, 0)
      expect(drawnIds()[0]).toBe('u1')
      expect(log.scrollTop).toBe(0)
    },
  )

  it('asks once the window reaches the first message it was given and the reader nears it', () => {
    const onReachStart = vi.fn()
    const { log } = renderList(turns(1, 20), { onReachStart })

    while (drawnIds()[0] !== 'u1') {
      expect(onReachStart).not.toHaveBeenCalled()
      scrollWithin(log, 0)
    }
    expect(onReachStart).toHaveBeenCalledTimes(1)
  })

  it('asks as it opens when what it was given is shorter than two screens', () => {
    const onReachStart = vi.fn()
    renderList(turns(1, 2), { onReachStart })

    expect(onReachStart).toHaveBeenCalledTimes(1)
  })

  it('asks only within two screens of the first message', () => {
    const conversation = turns(1, 3, (n) => `tall${n}`)
    const { log, rerender } = renderList(conversation)
    while (drawnIds()[0] !== 'utall1') {
      scrollWithin(log, 0)
    }
    scrollWithin(log, 2 * VIEW + 1)
    const onReachStart = vi.fn()

    rerender(conversation, { onReachStart })
    scrollWithin(log, 2 * VIEW + 1)
    expect(onReachStart).not.toHaveBeenCalled()

    scrollWithin(log, 2 * VIEW)
    expect(onReachStart).toHaveBeenCalledTimes(1)
  })

  it('asks as soon as the host can load more while the reader is already near the first message', () => {
    const conversation = turns(1, 2)
    const { rerender } = renderList(conversation)
    const onReachStart = vi.fn()

    rerender(conversation, { onReachStart })

    expect(onReachStart).toHaveBeenCalledTimes(1)
  })

  it('asks no more while a page loads, nor again for the same first message', () => {
    const onReachStart = vi.fn()
    const conversation = turns(5, 6)
    const { log, rerender } = renderList(conversation, { onReachStart, loadingStart: true })
    expect(onReachStart).not.toHaveBeenCalled()

    rerender(conversation, { onReachStart })
    expect(onReachStart).toHaveBeenCalledTimes(1)

    scrollWithin(log, 10)
    scrollWithin(log, 0)
    rerender(conversation, { onReachStart, loadingStart: true })
    rerender(conversation, { onReachStart })
    scrollWithin(log, 0)
    expect(onReachStart).toHaveBeenCalledTimes(1)

    // A page arrived, and the reader is still near the top: it asks for the one before.
    rerender([...turns(3, 4), ...conversation], { onReachStart })
    while (drawnIds()[0] !== 'u3') {
      scrollWithin(log, 0)
    }
    expect(onReachStart).toHaveBeenCalledTimes(2)
  })
})

describe('ChatMessageList loading earlier messages', () => {
  it('shows a row of a fixed height above the first message while a page loads', () => {
    const conversation = turns(5, 6)
    const { rerender } = renderList(conversation)
    expect(screen.queryByRole('status', { name: 'Loading earlier messages' })).toBeNull()

    rerender(conversation, { loadingStart: true })

    const loading = screen.getByRole('status', { name: 'Loading earlier messages' })
    expect(loading).toHaveClass('h-12')
    expect(loading.nextElementSibling?.querySelector('[data-id]')).toHaveAttribute('data-id', 'u5')
    expect(loading).not.toHaveAttribute('data-row')
  })

  it('shows no such row above a window that starts further down', () => {
    const { rerender } = renderList(turns(1, 10))
    expect(drawnIds()[0]).not.toBe('u1')

    rerender(turns(1, 10), { loadingStart: true })

    expect(screen.queryByRole('status', { name: 'Loading earlier messages' })).toBeNull()
  })

  it('keeps the row in view where it was as the loading row comes and goes', () => {
    const conversation = turns(5, 6)
    const { log, rerender } = renderList(conversation)
    scrollWithin(log, 100)
    const top = rowTop('a5')

    rerender(conversation, { loadingStart: true })
    expect(rowTop('a5')).toBe(top)

    rerender(conversation, { loadingStart: false })
    expect(rowTop('a5')).toBe(top)
  })

  it('shows the loading row to a reader already at the top, rather than keeping it out of view', () => {
    const conversation = turns(5, 6)
    const { log, rerender } = renderList(conversation)
    scrollWithin(log, 0)

    rerender(conversation, { loadingStart: true })

    expect(log.scrollTop).toBe(0)
    expect(rowTop('u5')).toBe(LOADING)
    expect(screen.getByRole('status', { name: 'Loading earlier messages' })).toHaveTextContent(
      'Loading earlier messages',
    )
  })

  it.each([
    ['short', (n: number) => `${n}`],
    ['tall', (n: number) => `tall${n}`],
  ])('keeps the row in view where it was as %s earlier messages arrive above it', (_, id) => {
    const conversation = turns(9, 12)
    const { log, rerender } = renderList(conversation, { loadingStart: true })
    while (drawnIds()[0] !== 'u9') {
      scrollWithin(log, 0)
    }
    scrollWithin(log, LOADING + 50)
    const top = rowTop('u9')
    expect(top).toBe(-50)

    const earlier = turns(1, 8, id)
    rerender([...earlier, ...conversation], { loadingStart: false })
    // The reader is near the top of what is drawn, so it draws the turns that arrived.
    expect(drawnIds()[0]).not.toBe('u9')
    expect(rowTop('u9')).toBe(top)
    scrollWithin(log, log.scrollTop)
    expect(rowTop('u9')).toBe(top)
  })
})

describe('ChatMessageList pinning a prompt it was not given', () => {
  // The reply the host gave the end of, then a turn of its own.
  const conversation: Message[] = [
    { id: 'tall-reply', role: 'assistant', content: 'Read the logs.' },
    { id: 'u2', role: 'user', content: 'And now?' },
    { id: 'tall-answer', role: 'assistant', content: 'Fixed.' },
  ]

  it('pins the earlier prompt over the messages before the first prompt it was given', () => {
    const { log } = renderList(conversation, {
      pinPrompt: true,
      earlierPrompt: 'Why does shard 12 fail?\nIt hangs at the form',
    })

    scrollWithin(log, 400)
    settle()

    const pin = screen.getByRole('button', { name: 'Go to message: Why does shard 12 fail?…' })
    expect(pin).toHaveTextContent('Why does shard 12 fail?…')
  })

  it("pins the turn's own prompt once the reader reaches it", () => {
    const { log } = renderList(conversation, {
      pinPrompt: true,
      earlierPrompt: 'Why does shard 12 fail?',
    })

    scrollWithin(log, TALL + ROW + 50)
    settle()

    expect(screen.getByRole('button', { name: 'Go to message: And now?' })).toBeInTheDocument()
  })

  it.each(['streamingStore', 'streamingMessage'])(
    'pins the earlier prompt over a reply still being written that it was given as its %s alone',
    (mode) => {
      const reply: Message = { id: 'streaming', role: 'assistant', content: 'Still working.' }
      const stream =
        mode === 'streamingStore'
          ? { streamingStore: { subscribe: () => () => {}, getSnapshot: () => reply } }
          : { streamingMessage: reply }
      renderList([], {
        ...stream,
        isStreaming: true,
        pinPrompt: true,
        earlierPrompt: 'Why does shard 12 fail?',
      })

      expect(
        screen.getByRole('button', { name: 'Go to message: Why does shard 12 fail?' }),
      ).toBeInTheDocument()
    },
  )

  it('pins nothing over the row loading the messages above a reply still being written that it was given alone', () => {
    const reply: Message = { id: 'streaming', role: 'assistant', content: 'Still working.' }
    const { log } = renderList([], {
      streamingMessage: reply,
      isStreaming: true,
      pinPrompt: true,
      earlierPrompt: 'Why does shard 12 fail?',
      loadingStart: true,
    })

    scrollWithin(log, 0)
    expect(rowTop(reply.id)).toBe(LOADING)

    expect(screen.queryByRole('button', { name: /Go to message/ })).toBeNull()
  })

  it('pins nothing over those messages without one', () => {
    const { log } = renderList(conversation, { pinPrompt: true })

    scrollWithin(log, 400)
    settle()

    expect(screen.queryByRole('button', { name: /Go to message/ })).toBeNull()
  })

  it('goes to the first message it was given when the earlier prompt is clicked', () => {
    const scrollTo = vi.fn()
    HTMLElement.prototype.scrollTo = scrollTo
    const { log } = renderList(conversation, {
      pinPrompt: true,
      earlierPrompt: 'Why does shard 12 fail?',
    })
    scrollWithin(log, 400)
    settle()

    fireEvent.click(screen.getByRole('button', { name: 'Go to message: Why does shard 12 fail?' }))

    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }))
  })
})
