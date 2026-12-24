// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, within } from '@testing-library/react'
import { createRef, type ReactNode, type Ref } from 'react'
import type { useChat, useChatStream } from '../core/ChatProvider'
import { ChatConfigProvider, resolveChatConfig } from '../core/config'
import type { ApprovalPart, ChatMessage as Message, ToolCallPart } from '../types'
import ChatMessageList, { type ChatMessageListHandle } from './ChatMessageList'

type ChatState = ReturnType<typeof useChat> & ReturnType<typeof useChatStream>

const mockChat = {
  adapter: { attachments: undefined },
  isStreaming: true,
  isThinking: false,
  streamingContent: '',
  streamingReasoning: '',
  streamingParts: [],
  thinkingStartTime: null,
} as unknown as ChatState

const messageRenders: string[] = []

vi.mock('../core/ChatProvider', () => ({
  useChat: () => mockChat,
  useChatStream: () => mockChat,
}))

vi.mock('./ChatMessage', async () => {
  const { useAnswerSending } = await import('./agent/answerSending')
  function AnswerButton() {
    const { answer } = useAnswerSending<'submit'>('ap1', () => undefined)
    return (
      <button type="button" onClick={() => answer('submit', { kind: 'ask', answers: [] })}>
        Send
      </button>
    )
  }
  return {
    __esModule: true,
    default: (props: { message: Message; status?: ReactNode }) => {
      messageRenders.push(props.message.id)
      return (
        <div data-testid="chat-message">
          {props.status}
          {props.message.id === 'ask' && <AnswerButton />}
        </div>
      )
    },
  }
})

vi.mock('../ui/Markdown', () => ({
  __esModule: true,
  default: ({ children }: { children: string }) => <div>{children}</div>,
}))

vi.mock('./agent/AgentMessageParts', () => ({
  __esModule: true,
  default: () => <div data-testid="agent-parts" />,
}))

const createMockMessage = (overrides: Partial<Message> = {}): Message => ({
  id: `msg-${Math.random().toString(36).substring(7)}`,
  role: 'user',
  content: 'Test message content',
  ...overrides,
})

function renderStreaming(
  content: string,
  queuedMessages?: Message[],
  ref?: Ref<ChatMessageListHandle>,
) {
  const props = {
    messages: [createMockMessage({ id: 'm1' })],
    allMessages: [] as Message[],
    ref,
  }
  const result = render(
    <ChatMessageList
      {...props}
      {...(queuedMessages ? { queuedMessages } : {})}
      streamingMessage={createMockMessage({
        id: 'stream',
        role: 'assistant',
        content,
      })}
    />,
  )
  const rerenderStreaming = (nextContent: string, nextQueued = queuedMessages) =>
    result.rerender(
      <ChatMessageList
        {...props}
        {...(nextQueued ? { queuedMessages: nextQueued } : {})}
        streamingMessage={createMockMessage({
          id: 'stream',
          role: 'assistant',
          content: nextContent,
        })}
      />,
    )
  const container = result.container.firstElementChild as HTMLElement
  return { container, rerenderStreaming }
}

function setDimensions(
  el: HTMLElement,
  { scrollHeight, clientHeight }: { scrollHeight: number; clientHeight: number },
) {
  Object.defineProperty(el, 'scrollHeight', {
    configurable: true,
    value: scrollHeight,
  })
  Object.defineProperty(el, 'clientHeight', {
    configurable: true,
    value: clientHeight,
  })
}

// Arms stick-to-bottom: a 1000px-tall document in a 400px viewport, scrolled
// to the very bottom, with a scroll event so the tracker records the position.
function armAtBottom(container: HTMLElement) {
  setDimensions(container, { scrollHeight: 1000, clientHeight: 400 })
  container.scrollTop = 600
  fireEvent.scroll(container)
}

describe('ChatMessageList stick-to-bottom', () => {
  it('follows the stream while the user sits at the bottom', () => {
    const { container, rerenderStreaming } = renderStreaming('a')
    armAtBottom(container)

    setDimensions(container, { scrollHeight: 1200, clientHeight: 400 })
    rerenderStreaming('ab')

    expect(container.scrollTop).toBe(1200)
  })

  it('keeps following after a wheel-down', () => {
    const { container, rerenderStreaming } = renderStreaming('a')
    armAtBottom(container)

    fireEvent.wheel(container, { deltaY: 40 })
    setDimensions(container, { scrollHeight: 1200, clientHeight: 400 })
    rerenderStreaming('ab')

    expect(container.scrollTop).toBe(1200)
  })

  it('releases on wheel-up and stays released within the threshold', () => {
    const { container, rerenderStreaming } = renderStreaming('a')
    armAtBottom(container)

    // A small wheel-up leaves the user within the 24px re-arm threshold; the
    // wheel release must win and the following scroll event must not re-arm.
    fireEvent.wheel(container, { deltaY: -10 })
    container.scrollTop = 590
    fireEvent.scroll(container)

    setDimensions(container, { scrollHeight: 1200, clientHeight: 400 })
    rerenderStreaming('ab')

    expect(container.scrollTop).toBe(590)
  })

  it('releases on scrolls past the threshold without a wheel event', () => {
    const { container, rerenderStreaming } = renderStreaming('a')
    armAtBottom(container)

    // Keyboard or scrollbar-drag scrolling produces only scroll events.
    container.scrollTop = 400
    fireEvent.scroll(container)

    setDimensions(container, { scrollHeight: 1200, clientHeight: 400 })
    rerenderStreaming('ab')

    expect(container.scrollTop).toBe(400)
  })

  it('re-arms when the user scrolls back down to the bottom', () => {
    const { container, rerenderStreaming } = renderStreaming('a')
    armAtBottom(container)

    fireEvent.wheel(container, { deltaY: -10 })
    container.scrollTop = 400
    fireEvent.scroll(container)

    container.scrollTop = 585
    fireEvent.scroll(container)

    setDimensions(container, { scrollHeight: 1200, clientHeight: 400 })
    rerenderStreaming('ab')

    expect(container.scrollTop).toBe(1200)
  })

  it('an upward scroll near the bottom never re-arms', () => {
    const { container, rerenderStreaming } = renderStreaming('a')
    armAtBottom(container)

    fireEvent.wheel(container, { deltaY: -10 })
    // Drift upward in tiny steps, every position within the threshold.
    container.scrollTop = 595
    fireEvent.scroll(container)
    container.scrollTop = 590
    fireEvent.scroll(container)

    setDimensions(container, { scrollHeight: 1200, clientHeight: 400 })
    rerenderStreaming('ab')

    expect(container.scrollTop).toBe(590)
  })

  it('releases on touch scrolling', () => {
    const { container, rerenderStreaming } = renderStreaming('a')
    armAtBottom(container)

    fireEvent.touchMove(container)
    container.scrollTop = 590
    fireEvent.scroll(container)

    setDimensions(container, { scrollHeight: 1200, clientHeight: 400 })
    rerenderStreaming('ab')

    expect(container.scrollTop).toBe(590)
  })

  // An anchoring adjustment at the bottom would read as the reader scrolling
  // up; a reader who did scroll up keeps their place through changes above.
  it('turns scroll anchoring off only while it sits at the bottom', () => {
    const { container } = renderStreaming('a')
    armAtBottom(container)
    expect(container).toHaveClass('[overflow-anchor:none]')

    fireEvent.wheel(container, { deltaY: -40 })
    container.scrollTop = 200
    fireEvent.scroll(container)

    expect(container).not.toHaveClass('[overflow-anchor:none]')
  })
})

describe('ChatMessageList jumpToLatest', () => {
  it('returns a reader who scrolled up to the bottom and follows from there', () => {
    const list = createRef<ChatMessageListHandle>()
    const { container, rerenderStreaming } = renderStreaming('a', undefined, list)
    armAtBottom(container)
    fireEvent.wheel(container, { deltaY: -40 })
    container.scrollTop = 200
    fireEvent.scroll(container)

    act(() => list.current?.jumpToLatest())
    expect(container.scrollTop).toBe(1000)
    expect(container).toHaveClass('[overflow-anchor:none]')

    setDimensions(container, { scrollHeight: 1200, clientHeight: 400 })
    rerenderStreaming('ab')

    expect(container.scrollTop).toBe(1200)
  })
})

describe('ChatMessageList reading the position before it follows', () => {
  it('keeps a jump up that a chunk beats to its scroll event', () => {
    const { container, rerenderStreaming } = renderStreaming('Hello')
    armAtBottom(container)

    container.scrollTop = 300
    setDimensions(container, { scrollHeight: 1300, clientHeight: 400 })
    rerenderStreaming('Hello there')
    fireEvent.scroll(container)
    rerenderStreaming('Hello there again')

    expect(container.scrollTop).toBe(300)
  })

  it('keeps a jump up that growth beats to its scroll event', () => {
    const resizedBy: (() => void)[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resizedBy.push(callback)
        }
        observe() {}
        disconnect() {}
      },
    )
    const { container } = renderStreaming('Hello')
    armAtBottom(container)

    container.scrollTop = 300
    setDimensions(container, { scrollHeight: 1300, clientHeight: 400 })
    resizedBy.at(-1)?.()
    vi.unstubAllGlobals()

    expect(container.scrollTop).toBe(300)
  })

  it('follows a long reply rejoined after a conversation that had scrolled far', () => {
    const props = { allMessages: [] as Message[] }
    const reply = createMockMessage({ id: 'stream', role: 'assistant', content: 'Hello' })
    const { container, rerender } = render(
      <ChatMessageList
        {...props}
        messages={[createMockMessage({ id: 'm1' })]}
        streamingMessage={reply}
      />,
    )
    // The list keeps its element through the empty state, and has no listeners
    // there to report the position falling back to the top.
    const list = container.firstElementChild as HTMLElement
    armAtBottom(list)
    rerender(<ChatMessageList {...props} messages={[]} />)
    list.scrollTop = 0

    setDimensions(list, { scrollHeight: 900, clientHeight: 400 })
    rerender(<ChatMessageList {...props} messages={[]} streamingMessage={reply} />)

    expect(list.scrollTop).toBe(900)
  })
})

describe('ChatMessageList with a message queued behind a reply', () => {
  const first = createMockMessage({ id: 'q1' })
  const second = createMockMessage({ id: 'q2' })

  it('keeps following the reply, so the message below it stays in view', () => {
    const { container, rerenderStreaming } = renderStreaming('Hello', [first])
    armAtBottom(container)

    setDimensions(container, { scrollHeight: 1200, clientHeight: 400 })
    rerenderStreaming('Hello there')

    expect(container.scrollTop).toBe(1200)
  })

  it('brings each message into view as it is sent', () => {
    const { container, rerenderStreaming } = renderStreaming('Hello', [first])
    armAtBottom(container)

    setDimensions(container, { scrollHeight: 1100, clientHeight: 400 })
    rerenderStreaming('Hello', [first, second])

    expect(container.scrollTop).toBe(1100)
  })

  it('keeps following when a picture lands before the scroll to it reports', () => {
    const { container, rerenderStreaming } = renderStreaming('Hello', [first])
    armAtBottom(container)

    setDimensions(container, { scrollHeight: 1149, clientHeight: 400 })
    container.scrollTop = 683
    fireEvent.scroll(container)
    setDimensions(container, { scrollHeight: 1300, clientHeight: 400 })
    rerenderStreaming('Hello there')

    expect(container.scrollTop).toBe(1300)
  })

  it('leaves a reader who dragged the scrollbar up where they are', () => {
    const { container, rerenderStreaming } = renderStreaming('Hello', [first])
    armAtBottom(container)

    container.scrollTop = 300
    fireEvent.scroll(container)
    setDimensions(container, { scrollHeight: 1300, clientHeight: 400 })
    rerenderStreaming('Hello there')

    expect(container.scrollTop).toBe(300)
  })

  it('leaves a reader who scrolled up where they are', () => {
    const { container, rerenderStreaming } = renderStreaming('Hello')
    armAtBottom(container)
    fireEvent.wheel(container, { deltaY: -40 })
    container.scrollTop = 200
    fireEvent.scroll(container)

    setDimensions(container, { scrollHeight: 1200, clientHeight: 400 })
    rerenderStreaming('Hello', [first])

    expect(container.scrollTop).toBe(200)
  })
})

describe('ChatMessageList after a reply', () => {
  let resized: (() => void) | undefined
  let observed: Element[] = []

  beforeEach(() => {
    mockChat.isStreaming = false
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback
        }
        observe(el: Element) {
          observed.push(el)
        }
        disconnect() {}
      },
    )
  })

  afterEach(() => {
    mockChat.isStreaming = true
    resized = undefined
    observed = []
    vi.unstubAllGlobals()
  })

  const renderDone = (queuedMessages?: Message[]) => {
    const props = {
      allMessages: [] as Message[],
      ...(queuedMessages ? { queuedMessages } : {}),
    }
    const result = render(
      <ChatMessageList {...props} messages={[createMockMessage({ id: 'm1' })]} />,
    )
    const container = result.container.firstElementChild as HTMLElement
    const addMessage = () =>
      result.rerender(
        <ChatMessageList
          {...props}
          messages={[createMockMessage({ id: 'm1' }), createMockMessage({ id: 'm2' })]}
        />,
      )
    return { container, addMessage }
  }

  // A host that shows the transcript it has, then the rest once it has fetched
  // it: the reader lands on the newest turn without watching the list glide.
  it('lands on turns that arrive after it opened before they paint, moving only the list', () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const first = createMockMessage({ id: 'm1' })
    const result = render(<ChatMessageList messages={[first]} allMessages={[]} />)
    const container = result.container.firstElementChild as HTMLElement
    const scrollTo = vi.fn()
    container.scrollTo = scrollTo as typeof container.scrollTo
    armAtBottom(container)

    setDimensions(container, { scrollHeight: 4000, clientHeight: 400 })
    result.rerender(
      <ChatMessageList
        messages={[first, createMockMessage({ id: 'm2' }), createMockMessage({ id: 'm3' })]}
        allMessages={[]}
      />,
    )

    expect(container.scrollTop).toBe(4000)
    expect(scrollTo).not.toHaveBeenCalled()
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('leaves a reader who scrolled up where they are as a message arrives', () => {
    const { container, addMessage } = renderDone()
    armAtBottom(container)
    fireEvent.wheel(container, { deltaY: -40 })
    container.scrollTop = 200
    fireEvent.scroll(container)

    setDimensions(container, { scrollHeight: 1200, clientHeight: 400 })
    addMessage()

    expect(container.scrollTop).toBe(200)
  })

  it.each([false, true])(
    'holds no height in the empty list once the conversation empties (pinned prompt: %s)',
    (pinPrompt) => {
      const first = createMockMessage({ id: 'm1' })
      const { container, rerender } = render(
        <ChatMessageList messages={[first]} allMessages={[first]} pinPrompt={pinPrompt} />,
      )
      const content = container.querySelector('[data-transcript]') as HTMLElement
      Object.defineProperty(content, 'offsetHeight', { configurable: true, value: 900 })
      resized?.()
      expect(container.querySelector('[style*="min-height"]')).not.toBeNull()

      rerender(<ChatMessageList messages={[]} allMessages={[]} pinPrompt={pinPrompt} />)

      expect(container.querySelector('[style*="min-height"]')).toBeNull()
    },
  )

  it('follows the composer as it grows, so it never covers the last lines', () => {
    const result = render(
      <ChatMessageList
        messages={[createMockMessage({ id: 'm1' })]}
        allMessages={[]}
        inputElement={<textarea aria-label="Message" />}
      />,
    )
    const container = result.container.firstElementChild as HTMLElement
    expect(observed).toContain(container.querySelector('[data-composer-dock]'))
    armAtBottom(container)

    setDimensions(container, { scrollHeight: 1040, clientHeight: 400 })
    resized?.()

    expect(container.scrollTop).toBe(1040)
  })

  it('lets a reply that finished streaming take its row without entering again', () => {
    const user = createMockMessage({ id: 'm1' })
    const result = render(
      <ChatMessageList
        messages={[user]}
        allMessages={[]}
        isStreaming
        streamingMessage={createMockMessage({ id: 'stream', role: 'assistant', content: 'Done.' })}
      />,
    )
    const container = result.container.firstElementChild as HTMLElement
    const scrollTo = vi.fn()
    container.scrollTo = scrollTo as typeof container.scrollTo
    armAtBottom(container)

    result.rerender(
      <ChatMessageList
        messages={[user, createMockMessage({ id: 'm2', role: 'assistant', content: 'Done.' })]}
        allMessages={[]}
        isStreaming={false}
        streamingMessage={null}
      />,
    )

    const rows = result.getAllByTestId('chat-message')
    expect(rows).toHaveLength(2)
    expect(rows[1]?.parentElement).not.toHaveClass('animate-chat-enter')
    expect(scrollTo).not.toHaveBeenCalled()
  })

  // WebKit lays the list out partway through inserting the finished reply,
  // before it counts toward the list's height. The floor keeps that layout
  // from clamping the position of a reader at the bottom.
  it('holds the height it last observed through the commit that swaps the finished reply in', () => {
    const user = createMockMessage({ id: 'm1' })
    const result = render(
      <ChatMessageList
        messages={[user]}
        allMessages={[]}
        isStreaming
        streamingMessage={createMockMessage({ id: 'stream', role: 'assistant', content: 'Done.' })}
      />,
    )
    const floor = result.container.firstElementChild?.firstElementChild as HTMLElement
    const content = floor.firstElementChild as HTMLElement
    Object.defineProperty(content, 'offsetHeight', { configurable: true, value: 900 })
    resized?.()

    result.rerender(
      <ChatMessageList
        messages={[user, createMockMessage({ id: 'm2', role: 'assistant', content: 'Done.' })]}
        allMessages={[]}
        isStreaming={false}
        streamingMessage={null}
      />,
    )
    expect(floor).toHaveStyle({ minHeight: '900px' })

    Object.defineProperty(content, 'offsetHeight', { configurable: true, value: 860 })
    resized?.()
    expect(floor).toHaveStyle({ minHeight: '860px' })
  })

  it('still lets a new question enter', () => {
    const { container, addMessage } = renderDone()
    armAtBottom(container)
    addMessage()
    const rows = container.querySelectorAll('[data-testid="chat-message"]')
    expect(rows[1]?.parentElement).toHaveClass('animate-chat-enter')
  })

  it('keeps a new question entering through a render that comes meanwhile', () => {
    const { container, addMessage } = renderDone()
    armAtBottom(container)
    addMessage()
    addMessage()
    const row = container.querySelector('[data-row="m2"]') as HTMLElement
    expect(row).toHaveClass('animate-chat-enter')

    // jsdom has no AnimationEvent, so React listens for the prefixed name.
    fireEvent(row, new Event('webkitAnimationEnd', { bubbles: true }))
    addMessage()
    expect(row).not.toHaveClass('animate-chat-enter')
  })

  it('keeps the row of a message the server names, without entering it again', () => {
    const first = createMockMessage({ id: 'm1' })
    const list = (sent: Partial<Message>) => (
      <ChatMessageList messages={[first, createMockMessage(sent)]} allMessages={[]} />
    )
    const { container, rerender } = render(list({ id: 'own-1' }))
    const row = container.querySelector('[data-row="own-1"]')
    rerender(list({ id: 'u:1', rowId: 'own-1' }))
    expect(container.querySelector('[data-row="u:1"]')).toBe(row)
    expect(row).not.toHaveClass('animate-chat-enter')
  })

  it('does not enter a message again as it leaves the queue for the conversation', () => {
    const first = createMockMessage({ id: 'm1' })
    const next = createMockMessage({ id: 'q1' })
    const list = (messages: Message[], queued: Message[]) => (
      <ChatMessageList messages={messages} allMessages={[]} queuedMessages={queued} />
    )
    const { container, rerender } = render(list([first], [next]))
    rerender(list([first, next], []))
    expect(container.querySelector('[data-row="q1"]')).not.toHaveClass('animate-chat-enter')
  })

  describe('sending', () => {
    const transform = (container: HTMLElement) =>
      (container.querySelector('[data-transcript]') as HTMLElement | null)?.style.transform

    /** Lays the list out as a browser does: it scrolls no further than its end, which moves it
     *  back when it gets shorter, and its rows show where it is scrolled and moved to. */
    function layOut(container: HTMLElement, tops: Record<string, number>) {
      let at = container.scrollTop
      const inRange = () => {
        at = Math.max(0, Math.min(at, container.scrollHeight - container.clientHeight))
        return at
      }
      Object.defineProperty(container, 'scrollTop', {
        configurable: true,
        get: inRange,
        set: (value: number) => {
          at = value
          inRange()
        },
      })
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: Element,
      ) {
        const top = tops[this.getAttribute('data-row') ?? ''] ?? 0
        const eased = Number.parseFloat(/\((.*)px\)/.exec(transform(container) ?? '')?.[1] ?? '0')
        return new DOMRect(0, this === container ? 0 : top - container.scrollTop + eased, 100, 20)
      })
    }

    function grow(container: HTMLElement, by: number) {
      setDimensions(container, { scrollHeight: container.scrollHeight + by, clientHeight: 400 })
      return container.scrollTop
    }

    /** Past the moments after a conversation opens, in which nothing eases. */
    const settled = () => vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 1000)

    function setup(props: Partial<Parameters<typeof ChatMessageList>[0]> = {}) {
      const ref = createRef<ChatMessageListHandle>()
      const show = (...ids: string[]) => (
        <ChatMessageList
          messages={ids.map((id) => createMockMessage({ id }))}
          allMessages={[]}
          ref={ref}
          {...props}
        />
      )
      const result = render(show('m1'))
      const container = result.container.firstElementChild as HTMLElement
      armAtBottom(container)
      layOut(container, { m1: 900 })
      return {
        ref,
        container,
        show: (...ids: string[]) => result.rerender(show(...ids)),
        add: () => result.rerender(show('m1', 'm2')),
      }
    }

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('rises from where the rows were, though the list is at its end at once', () => {
      const { ref, container, add } = setup()
      ref.current?.send()
      grow(container, 90)
      add()
      expect(container.scrollTop).toBe(690)
      expect(transform(container)).toBe('translateY(90px)')
    })

    it('measures the rise once the turns drawn again above have settled', () => {
      const { ref, container, add } = setup()
      ref.current?.send()
      add()
      grow(container, 260)
      resized?.()
      expect(container.scrollTop).toBe(860)
      expect(transform(container)).toBe('translateY(260px)')
    })

    it('rises for one sent while the last is still being watched for', () => {
      const { ref, container, show } = setup()
      ref.current?.send()
      show('m1', 'm2')
      ref.current?.send()
      grow(container, 90)
      show('m1', 'm2', 'm3')
      expect(transform(container)).toBe('translateY(90px)')
    })

    it('goes straight to the end from far up the conversation', () => {
      const { ref, container, add } = setup()
      container.scrollTop = 0
      fireEvent.scroll(container)
      ref.current?.send()
      add()
      expect(container.scrollTop).toBe(600)
      expect(transform(container)).toBe('')
    })

    it('goes straight to a tall message that was not sent here', () => {
      const { container, add } = setup()
      settled()
      grow(container, 200)
      add()
      expect(container.scrollTop).toBe(800)
      expect(transform(container)).toBe('')
    })

    it.each([
      ['down as the composer gets shorter', -38],
      ['up as a line is added', 24],
    ])('eases %s', (_, by) => {
      const { container } = setup()
      settled()
      grow(container, by)
      resized?.()
      expect(container.scrollTop).toBe(600 + by)
      expect(transform(container)).toBe(`translateY(${by}px)`)
    })

    it('keeps following as the composer it empties lets the browser move the list back', () => {
      const { ref, container, add } = setup({ inputElement: <textarea aria-label="Message" /> })
      const dock = container.querySelector('[data-composer-dock]') as HTMLElement
      const dockHeight = (value: number) =>
        Object.defineProperty(dock, 'offsetHeight', { configurable: true, value })
      dockHeight(200)
      fireEvent.scroll(container)
      ref.current?.send()

      dockHeight(150)
      expect(grow(container, -50)).toBe(550)
      grow(container, 310)
      add()
      expect(container.scrollTop).toBe(860)
      expect(within(container).queryByText('Jump to latest')).not.toBeInTheDocument()

      // While the composer keeps its height, a move up is the reader's.
      container.scrollTop = 550
      fireEvent.scroll(container)
      expect(within(container).getByText('Jump to latest')).toBeInTheDocument()
    })

    it('leaves the rows where they are drawn for a reader who scrolls up as they ease', () => {
      const { ref, container, add } = setup()
      ref.current?.send()
      grow(container, 90)
      add()
      const row = container.querySelector('[data-row="m1"]') as HTMLElement
      const { top } = row.getBoundingClientRect()
      fireEvent.wheel(container, { deltaY: -40 })
      expect(transform(container)).toBe('')
      expect(row.getBoundingClientRect().top).toBe(top)
    })

    it('leaves the rows where they are drawn as a search scrolls to a match among them', () => {
      const { ref, container, add } = setup()
      ref.current?.send()
      grow(container, 90)
      add()
      const row = container.querySelector('[data-row="m1"]') as HTMLElement
      container.scrollTop -= 200
      const { top } = row.getBoundingClientRect()
      fireEvent.scroll(container)
      expect(transform(container)).toBe('')
      expect(row.getBoundingClientRect().top).toBe(top)
    })

    it('puts the rows in place before a message among them is measured', async () => {
      const { ref, container, add } = setup()
      ref.current?.send()
      grow(container, 90)
      add()
      await ref.current?.reveal('m1')
      expect(transform(container)).toBe('')
    })

    it('stays where a reader near the end scrolled up to, as more arrives', () => {
      const { ref, container, show } = setup()
      ref.current?.send()
      grow(container, 15)
      show('m1', 'm2')
      fireEvent.wheel(container, { deltaY: -4 })
      // The move the list made to keep the rows still is reported like any other.
      fireEvent.scroll(container)
      container.scrollTop -= 4
      fireEvent.scroll(container)
      const at = container.scrollTop
      grow(container, 24)
      show('m1', 'm2', 'm3')
      expect(container.scrollTop).toBe(at)
    })

    it('goes on easing down for a reader who scrolls up at the very end, rather than jump', () => {
      const { container } = setup()
      settled()
      grow(container, -38)
      resized?.()
      const row = container.querySelector('[data-row="m1"]') as HTMLElement
      const { top } = row.getBoundingClientRect()
      fireEvent.wheel(container, { deltaY: -4 })
      expect(row.getBoundingClientRect().top).toBe(top)
      expect(transform(container)).toBe('translateY(-38px)')
    })

    it('watches as long for each message sent as for the one before', async () => {
      const { ref, container, add } = setup()
      const clock = vi.spyOn(performance, 'now')
      const start = performance.now()
      ref.current?.send()
      clock.mockReturnValue(start + 1400)
      ref.current?.send()
      clock.mockReturnValue(start + 1600)
      await new Promise((resolve) => requestAnimationFrame(resolve))
      grow(container, 200)
      add()
      expect(transform(container)).toBe('translateY(200px)')
    })

    it('leaves no easing for the conversation shown next', async () => {
      const { ref, container, add, show } = setup()
      ref.current?.send()
      grow(container, 90)
      add()
      expect(transform(container)).toBe('translateY(90px)')
      show()
      show('n1')
      await new Promise((resolve) => requestAnimationFrame(resolve))
      expect(transform(container)).toBe('')
    })
  })

  describe('a message that has not gone', () => {
    const failed = { state: 'failed' as const, text: 'The image did not upload.' }

    it.each([false, true])('says why and offers Retry and Edit (queued: %s)', (queued) => {
      const onRetryUnsent = vi.fn()
      const onEditQueued = vi.fn()
      const first = createMockMessage({ id: 'm1' })
      const next = createMockMessage({ id: 'm2' })
      const { getByTestId } = render(
        <ChatMessageList
          messages={queued ? [first] : [first, next]}
          allMessages={[]}
          queuedMessages={queued ? [next] : []}
          canRemoveQueued={() => true}
          unsent={new Map([['m2', failed]])}
          onRetryUnsent={onRetryUnsent}
          onEditQueued={onEditQueued}
        />,
      )
      const line = within(getByTestId(queued ? 'queued-status' : 'unsent-status'))
      expect(line.getByText(failed.text)).toBeInTheDocument()
      fireEvent.click(line.getByRole('button', { name: 'Retry' }))
      expect(onRetryUnsent).toHaveBeenCalledWith('m2')
      fireEvent.click(line.getByRole('button', { name: queued ? 'Edit queued messages' : 'Edit' }))
      expect(onEditQueued).toHaveBeenCalledTimes(1)
    })

    it('says so under each queued message that failed, and aloud', () => {
      const onRetryUnsent = vi.fn()
      const list = (...ids: string[]) => (
        <ChatMessageList
          messages={[createMockMessage({ id: 'm1' })]}
          allMessages={[]}
          queuedMessages={[createMockMessage({ id: 'q1' }), createMockMessage({ id: 'q2' })]}
          canRemoveQueued={() => true}
          unsent={new Map(ids.map((id) => [id, failed]))}
          onRetryUnsent={onRetryUnsent}
          onEditQueued={vi.fn()}
        />
      )
      const { getAllByRole, getAllByTestId, rerender } = render(list('q1'))
      const said = () =>
        getAllByRole('status').flatMap((status) => within(status).queryAllByText(failed.text))
      expect(said()).toHaveLength(1)
      // The second is added to what is said, so it is heard though it failed for the same reason.
      rerender(list('q1', 'q2'))
      expect(said()).toHaveLength(2)
      expect(getAllByTestId('queued-status')).toHaveLength(2)
      for (const retry of getAllByRole('button', { name: 'Retry' })) {
        fireEvent.click(retry)
      }
      expect(onRetryUnsent.mock.calls).toEqual([['q1'], ['q2']])
    })

    it('says it is uploading in place of when it reaches the model, with nothing to retry', () => {
      const { getByTestId } = render(
        <ChatMessageList
          messages={[createMockMessage({ id: 'm1' })]}
          allMessages={[]}
          queuedMessages={[createMockMessage({ id: 'q1' })]}
          unsent={new Map([['q1', { state: 'uploading', text: 'Uploading the image' }]])}
          onRetryUnsent={vi.fn()}
        />,
      )
      const line = within(getByTestId('queued-status'))
      expect(line.getByText('Uploading the image')).toBeInTheDocument()
      expect(line.queryByText(/Queued/)).not.toBeInTheDocument()
      expect(line.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    })
  })

  it('follows a card that keeps growing while the reader sits at the bottom', () => {
    const { container } = renderDone()
    armAtBottom(container)

    setDimensions(container, { scrollHeight: 1300, clientHeight: 400 })
    resized?.()

    expect(container.scrollTop).toBe(1300)
  })

  it('follows a queued message that grows, as its picture loads', () => {
    const { container } = renderDone([createMockMessage({ id: 'q1' })])
    armAtBottom(container)

    setDimensions(container, { scrollHeight: 1200, clientHeight: 400 })
    resized?.()

    expect(container.scrollTop).toBe(1200)
  })

  it('follows a message queued when nothing else has been said', () => {
    const queued = [createMockMessage({ id: 'q1' })]
    const { rerender, container } = render(<ChatMessageList messages={[]} allMessages={[]} />)
    expect(resized).toBeUndefined()

    rerender(<ChatMessageList messages={[]} allMessages={[]} queuedMessages={queued} />)
    const list = container.firstElementChild as HTMLElement
    setDimensions(list, { scrollHeight: 900, clientHeight: 400 })
    resized?.()

    expect(list.scrollTop).toBe(900)
  })

  it('keeps a row the reader just opened under the pointer', () => {
    const { container } = renderDone()
    armAtBottom(container)
    const before = container.scrollTop
    fireEvent.click(container.querySelector('[data-testid]') ?? container.firstElementChild!)

    setDimensions(container, { scrollHeight: 1300, clientHeight: 400 })
    resized?.()

    expect(container.scrollTop).toBe(before)
  })

  it('follows what the turn adds after the reader answers an approval, however soon it comes', () => {
    const result = render(
      <ChatMessageList messages={[createMockMessage({ id: 'ask' })]} allMessages={[]} />,
    )
    const container = result.container.firstElementChild as HTMLElement
    armAtBottom(container)

    fireEvent.click(result.getByRole('button', { name: 'Send' }))
    setDimensions(container, { scrollHeight: 1300, clientHeight: 400 })
    resized?.()

    expect(container.scrollTop).toBe(1300)
  })

  it('leaves the reader where they are once they scrolled up', () => {
    const { container } = renderDone()
    armAtBottom(container)
    fireEvent.wheel(container, { deltaY: -40 })
    container.scrollTop = 200
    fireEvent.scroll(container)

    setDimensions(container, { scrollHeight: 1300, clientHeight: 400 })
    resized?.()

    expect(container.scrollTop).toBe(200)
  })
})

describe('ChatMessageList working indicator', () => {
  const toolPart: ToolCallPart = {
    kind: 'tool_call',
    id: 'tool-1',
    name: 'search',
    args: '{}',
    status: 'ok',
  }

  afterEach(() => {
    mockChat.streamingParts = []
  })

  const renderTurn = (streamingMessage?: Message) =>
    render(
      <ChatMessageList
        messages={[createMockMessage({ id: 'm1' })]}
        allMessages={[]}
        streamingMessage={streamingMessage ?? null}
      />,
    )

  it('stays visible after a tool call has streamed', () => {
    mockChat.streamingParts = [toolPart]

    const { queryByText } = renderTurn()

    expect(queryByText('Thinking…')).toBeInTheDocument()
  })

  it('is visible before any tool call', () => {
    const { queryByText } = renderTurn()

    expect(queryByText('Thinking…')).toBeInTheDocument()
  })

  it('goes away while an approval is waiting on the user', () => {
    const approval: ApprovalPart = {
      kind: 'approval',
      id: 'approval-1',
      approvalKind: 'confirm',
      toolName: 'bash',
    }
    mockChat.streamingParts = [toolPart, approval]

    const { queryByText } = renderTurn()

    expect(queryByText('Thinking…')).not.toBeInTheDocument()
  })

  it('comes back once the approval is answered', () => {
    const approval: ApprovalPart = {
      kind: 'approval',
      id: 'approval-1',
      approvalKind: 'confirm',
      toolName: 'bash',
      resolved: true,
    }
    mockChat.streamingParts = [toolPart, approval]

    const { queryByText } = renderTurn()

    expect(queryByText('Thinking…')).toBeInTheDocument()
  })

  it('goes away once the answer starts streaming', () => {
    mockChat.streamingParts = [toolPart]

    const { queryByText } = renderTurn(
      createMockMessage({ id: 'stream', role: 'assistant', content: 'hi' }),
    )

    expect(queryByText('Thinking…')).not.toBeInTheDocument()
  })
})

describe('ChatMessageList queued messages', () => {
  it('offers removal only for the queued messages the host says can go', () => {
    const onRemoveQueued = vi.fn()
    const { getAllByRole } = render(
      <ChatMessageList
        messages={[]}
        allMessages={[]}
        queuedMessages={[createMockMessage({ id: 'steered' }), createMockMessage({ id: 'queued' })]}
        onRemoveQueued={onRemoveQueued}
        canRemoveQueued={(id) => id === 'queued'}
      />,
    )
    const buttons = getAllByRole('button', { name: 'Remove queued message' })
    expect(buttons).toHaveLength(1)
    fireEvent.click(buttons[0]!)
    expect(onRemoveQueued).toHaveBeenCalledWith('queued')
  })

  it('says when each queued message reaches the model', () => {
    const queued = [createMockMessage({ id: 'steered' }), createMockMessage({ id: 'queued' })]
    const { getAllByTestId, rerender } = render(
      <ChatMessageList
        messages={[]}
        allMessages={[]}
        queuedMessages={queued}
        canRemoveQueued={(id) => id === 'queued'}
        queueDelivery="nextStep"
      />,
    )
    expect(getAllByTestId('queued-status').map((el) => el.textContent)).toEqual([
      'Sent to the running turn',
      'Queued · reaches the agent after its current step',
    ])

    rerender(<ChatMessageList messages={[]} allMessages={[]} queuedMessages={queued} />)
    expect(getAllByTestId('queued-status').map((el) => el.textContent)).toEqual([
      'Queued · sends when this reply finishes',
      'Queued · sends when this reply finishes',
    ])

    rerender(
      <ChatMessageList
        messages={[]}
        allMessages={[]}
        queuedMessages={queued}
        queueDelivery={(id) => (id === 'steered' ? 'nextStep' : 'afterReply')}
      />,
    )
    expect(getAllByTestId('queued-status').map((el) => el.textContent)).toEqual([
      'Queued · reaches the agent after its current step',
      'Queued · sends when this reply finishes',
    ])
  })

  it('with Edit, says each run once under its last message and offers Edit only on the last line', () => {
    const onEditQueued = vi.fn()
    const onRemoveQueued = vi.fn()
    const queued = ['read', 'steered-1', 'steered-2', 'plan'].map((id) => createMockMessage({ id }))
    const { getAllByTestId, getAllByRole, queryAllByRole } = render(
      <ChatMessageList
        messages={[]}
        allMessages={[]}
        queuedMessages={queued}
        canRemoveQueued={(id) => id !== 'read'}
        queueDelivery={(id) => (id === 'plan' ? 'afterReply' : 'nextStep')}
        onRemoveQueued={onRemoveQueued}
        onEditQueued={onEditQueued}
      />,
    )
    expect(getAllByTestId('queued-status').map((el) => el.textContent)).toEqual([
      'Sent to the running turn',
      'Queued · reaches the agent after its current step',
      'Queued · sends when this reply finishes·Edit',
    ])
    expect(queryAllByRole('button', { name: 'Remove queued message' })).toHaveLength(0)
    const edit = getAllByRole('button', { name: 'Edit queued messages' })
    expect(edit).toHaveLength(1)
    fireEvent.click(edit[0]!)
    expect(onEditQueued).toHaveBeenCalledTimes(1)
    expect(onRemoveQueued).not.toHaveBeenCalled()
  })

  it('offers Send now only where a message waits for the next step', () => {
    const onSendQueuedNow = vi.fn()
    const queued = ['read', 'steered', 'plan'].map((id) => createMockMessage({ id }))
    const { getAllByTestId, getAllByRole } = render(
      <ChatMessageList
        messages={[]}
        allMessages={[]}
        queuedMessages={queued}
        canRemoveQueued={(id) => id !== 'read'}
        queueDelivery={(id) => (id === 'plan' ? 'afterReply' : 'nextStep')}
        onSendQueuedNow={onSendQueuedNow}
      />,
    )
    const actions = getAllByTestId('queued-status').map((el) =>
      within(el)
        .queryAllByRole('button')
        .map((b) => b.textContent),
    )
    expect(actions).toEqual([[], ['Send now'], []])
    const sendNow = getAllByRole('button', { name: 'Send queued messages now' })
    expect(sendNow).toHaveLength(1)
    fireEvent.click(sendNow[0]!)
    expect(onSendQueuedNow).toHaveBeenCalledTimes(1)
  })

  it('replaces only the next-step action with a busy button until the host allows a retry', () => {
    const send = vi.fn()
    const queued = ['read', 'steered', 'plan'].map((id) => createMockMessage({ id }))
    const config = resolveChatConfig({ strings: { queue: { sendingNow: 'Enviando…' } } })
    const list = (sending: boolean) => (
      <ChatConfigProvider value={config}>
        <ChatMessageList
          messages={[]}
          allMessages={[]}
          queuedMessages={queued}
          canRemoveQueued={(id) => id !== 'read'}
          queueDelivery={(id) => (id === 'plan' ? 'afterReply' : 'nextStep')}
          onSendQueuedNow={send}
          sendingQueuedNow={sending}
          onEditQueued={vi.fn()}
          isStreaming
        />
      </ChatConfigProvider>
    )
    const { getAllByTestId, getByRole, rerender } = render(list(false))
    const status = getByRole('status')
    expect(status).toHaveClass('sr-only')
    expect(status).toBeEmptyDOMElement()
    expect(getByRole('log', { busy: true })).not.toContainElement(status)
    rerender(list(true))
    expect(getByRole('status')).toBe(status)
    expect(status).toHaveTextContent('Enviando…')
    expect(getAllByTestId('queued-status').map((el) => el.textContent)).toEqual([
      'Sent to the running turn',
      'Enviando…',
      'Queued · sends when this reply finishes·Edit',
    ])
    const busy = getByRole('button', { name: 'Enviando…', busy: true })
    expect(busy).toBeDisabled()
    expect(busy).toHaveAttribute('aria-live', 'off')
    fireEvent.click(busy)
    expect(send).not.toHaveBeenCalled()
    rerender(list(false))
    expect(getByRole('status')).toBe(status)
    expect(status).toBeEmptyDOMElement()
    fireEvent.click(getByRole('button', { name: 'Send queued messages now' }))
    expect(send).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])(
    'announces a first send even if its action goes away (pin: %s)',
    (pinPrompt) => {
      const first = createMockMessage({ id: 'first' })
      const later = createMockMessage({ id: 'later' })
      const sending = new Set([first.id])
      const list = (queued: Message[], send?: () => void) => (
        <ChatMessageList
          messages={[]}
          allMessages={[]}
          queuedMessages={queued}
          queueDelivery="nextStep"
          onSendQueuedNow={send}
          sendingQueuedNow={queued.length > 0 && sending}
          onEditQueued={vi.fn()}
          pinPrompt={pinPrompt}
          isStreaming
        />
      )
      const { getByRole, getAllByTestId, rerender } = render(list([]))
      const status = getByRole('status')
      expect(status).toBeEmptyDOMElement()
      rerender(list([first], vi.fn()))
      expect(getByRole('status')).toBe(status)
      expect(getByRole('log', { busy: true })).not.toContainElement(status)
      expect(status).toHaveTextContent('Sending…')
      const busy = getByRole('button', { name: 'Sending…', busy: true })
      rerender(list([first, later]))
      expect(getByRole('button', { name: 'Sending…', busy: true })).toBe(busy)
      expect(busy).toBeDisabled()
      expect(getByRole('status')).toBe(status)
      expect(status).toHaveTextContent('Sending…')
      expect(getAllByTestId('queued-status').map((el) => el.textContent)).toEqual([
        'Sending…',
        'Queued · reaches the agent after its current step·Edit',
      ])
      rerender(list([]))
      expect(getByRole('status')).toBe(status)
      expect(status).toBeEmptyDOMElement()
    },
  )

  it.each([false, true])(
    'waits for handoff even when nothing can be withdrawn (grouped: %s)',
    (grouped) => {
      const queued = ['first', 'second'].map((id) => createMockMessage({ id }))
      const batch = new Set(queued.map((m) => m.id))
      const list = (sent: number) => (
        <ChatMessageList
          messages={[]}
          allMessages={queued}
          queuedMessages={queued}
          handedOverMessages={queued.slice(0, sent)}
          canRemoveQueued={() => false}
          queueDelivery="nextStep"
          onEditQueued={grouped ? vi.fn() : undefined}
          onRemoveQueued={vi.fn()}
          onSendQueuedNow={vi.fn()}
          sendingQueuedNow={batch}
        />
      )
      const { getAllByTestId, getByRole, queryByRole, rerender } = render(list(0))
      const lines = () => getAllByTestId('queued-status').map((el) => el.textContent)
      expect(lines()).toEqual(grouped ? ['Sending…'] : ['Sending…', 'Sending…'])
      expect(queryByRole('button', { name: /Edit|Remove/ })).toBeNull()
      rerender(list(1))
      expect(lines()).toEqual(['Sent to the running turn', 'Sending…'])
      expect(getByRole('button', { name: 'Sending…', busy: true })).toBeDisabled()
      expect(getByRole('status')).toHaveTextContent('Sending…')
      rerender(list(2))
      expect(getByRole('status')).toBeEmptyDOMElement()
      expect(queryByRole('button', { name: 'Sending…' })).toBeNull()
    },
  )

  it('keeps messages queued during a send separate until the batch clears', () => {
    const batch = new Set(['first', 'second'])
    const queued = [...batch, 'later'].map((id) => createMockMessage({ id }))
    const send = vi.fn()
    const list = (pending: ReadonlySet<string>, sent: boolean) => (
      <ChatMessageList
        messages={[]}
        allMessages={[]}
        queuedMessages={queued}
        canRemoveQueued={(id) => !sent || !batch.has(id)}
        queueDelivery="nextStep"
        onSendQueuedNow={send}
        sendingQueuedNow={pending}
        onEditQueued={vi.fn()}
        pinPrompt
      />
    )
    const { getAllByTestId, getByRole, queryByRole, rerender } = render(list(batch, false))
    const lines = () => getAllByTestId('queued-status').map((el) => el.textContent)
    expect(lines()).toEqual(['Sending…', 'Queued · reaches the agent after its current step·Edit'])
    expect(getByRole('button', { busy: true, name: 'Sending…' })).toBeDisabled()
    const status = getByRole('status')
    expect(getByRole('log')).not.toContainElement(status)
    expect(status).toHaveTextContent('Sending…')
    rerender(list(batch, true))
    expect(lines()).toEqual([
      'Sent to the running turn',
      'Queued · reaches the agent after its current step·Edit',
    ])
    expect(queryByRole('button', { name: 'Send queued messages now' })).toBeNull()
    expect(status).toBeEmptyDOMElement()
    rerender(list(new Set(), true))
    fireEvent.click(getByRole('button', { name: 'Send queued messages now' }))
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('with Edit, offers Send now once, on the line of the run that waits for the next step', () => {
    const queued = ['steered-1', 'steered-2', 'plan'].map((id) => createMockMessage({ id }))
    const { getAllByTestId, getByRole } = render(
      <ChatMessageList
        messages={[]}
        allMessages={[]}
        queuedMessages={queued}
        queueDelivery={(id) => (id === 'plan' ? 'afterReply' : 'nextStep')}
        onEditQueued={vi.fn()}
        onSendQueuedNow={vi.fn()}
        sendQueuedNowShortcut="Mod+Enter"
      />,
    )
    const actions = getAllByTestId('queued-status').map((el) =>
      within(el)
        .queryAllByRole('button')
        .map((b) => b.textContent),
    )
    expect(actions).toEqual([['Send now'], ['Edit']])
    expect(
      getByRole('button', {
        name: 'Send queued messages now',
        description: 'The agent reads it right away',
      }),
    ).toBeInTheDocument()
  })

  it('offers no Edit once everything queued has been handed to the turn', () => {
    const queued = [createMockMessage({ id: 'read-1' }), createMockMessage({ id: 'read-2' })]
    const { getAllByTestId, queryByRole } = render(
      <ChatMessageList
        messages={[]}
        allMessages={[]}
        queuedMessages={queued}
        canRemoveQueued={() => false}
        onEditQueued={vi.fn()}
      />,
    )
    expect(getAllByTestId('queued-status').map((el) => el.textContent)).toEqual([
      'Sent to the running turn',
    ])
    expect(queryByRole('button', { name: 'Edit queued messages' })).toBeNull()
  })
})

describe('ChatMessageList composer', () => {
  it('keeps the composer it docks as the first message comes and goes', () => {
    const composer = <textarea aria-label="Message" />
    const { getByRole, rerender } = render(
      <ChatMessageList messages={[]} allMessages={[]} inputElement={composer} />,
    )
    const box = getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'still here' } })

    const first = createMockMessage({ id: 'm1' })
    rerender(<ChatMessageList messages={[first]} allMessages={[first]} inputElement={composer} />)
    expect(getByRole('textbox', { name: 'Message' })).toBe(box)

    rerender(<ChatMessageList messages={[]} allMessages={[]} inputElement={composer} />)
    expect(getByRole('textbox', { name: 'Message' })).toBe(box)
    expect(box.value).toBe('still here')
  })

  // A node handed another's place keeps its scroll and moves to the other's
  // styles, which a host's transitions animate.
  it.each([false, true])(
    'keeps the thread, its frame and a draft being typed as the first message comes (pinned prompt: %s)',
    (pinPrompt) => {
      const list = (messages: Message[]) => (
        <ChatMessageList
          messages={messages}
          allMessages={messages}
          pinPrompt={pinPrompt}
          footer={<p>Ask about your clusters</p>}
          inputElement={<textarea aria-label="Message" />}
        />
      )
      const { container, getByRole, rerender } = render(list([]))
      const frame = container.firstElementChild
      const thread = container.querySelector('.chat-thread')
      const dock = container.querySelector('[data-composer-dock]')
      const box = getByRole('textbox', { name: 'Message' })
      box.focus()
      fireEvent.change(box, { target: { value: 'still here' } })

      rerender(list([createMockMessage({ id: 'm1' })]))

      expect(getByRole('log')).toBe(thread)
      expect(container.firstElementChild).toBe(frame)
      expect(container.querySelector('[data-composer-dock]')).toBe(dock)
      expect(getByRole('textbox', { name: 'Message' })).toBe(box)
      expect(box).toHaveFocus()
      expect(box).toHaveValue('still here')
    },
  )

  it.each([false, true])(
    'keeps the thread, its frame and a focused draft as the conversation empties and fills again (pinned prompt: %s)',
    (pinPrompt) => {
      const list = (messages: Message[]) => (
        <ChatMessageList
          messages={messages}
          allMessages={messages}
          pinPrompt={pinPrompt}
          inputElement={<textarea aria-label="Message" />}
        />
      )
      const { container, getByRole, rerender } = render(list([createMockMessage({ id: 'm1' })]))
      const frame = container.firstElementChild
      const thread = getByRole('log')
      const box = getByRole('textbox', { name: 'Message' })
      box.focus()
      fireEvent.change(box, { target: { value: 'still here' } })

      rerender(list([]))
      expect(container.firstElementChild).toBe(frame)
      expect(getByRole('textbox', { name: 'Message' })).toBe(box)
      expect(box).toHaveFocus()

      rerender(list([createMockMessage({ id: 'm2' })]))
      expect(getByRole('log')).toBe(thread)
      expect(container.firstElementChild).toBe(frame)
      expect(getByRole('textbox', { name: 'Message' })).toBe(box)
      expect(box).toHaveFocus()
      expect(box).toHaveValue('still here')
    },
  )
})

describe('ChatMessageList as a log', () => {
  it('is a labeled live log, busy while a reply streams', () => {
    const { getByRole, rerender } = render(
      <ChatMessageList messages={[createMockMessage({ id: 'm1' })]} allMessages={[]} />,
    )
    const log = getByRole('log', { name: 'Conversation' })
    expect(log).toHaveAttribute('aria-busy', 'true')
    rerender(
      <ChatMessageList
        messages={[createMockMessage({ id: 'm1' })]}
        allMessages={[]}
        isStreaming={false}
        label="Agent session"
      />,
    )
    expect(getByRole('log', { name: 'Agent session' })).not.toHaveAttribute('aria-busy')
  })
})

describe('ChatMessageList while a reply streams', () => {
  afterEach(() => {
    mockChat.streamingContent = ''
    mockChat.isStreaming = true
  })

  it("shows the provider's reply without re-rendering the conversation per token", () => {
    const messages = [
      createMockMessage({ id: 'q', role: 'user' }),
      createMockMessage({ id: 'a', role: 'assistant' }),
    ]
    mockChat.streamingContent = 'One'
    const { rerender } = render(<ChatMessageList messages={messages} allMessages={messages} />)
    expect(messageRenders.filter((id) => id === 'streaming')).toHaveLength(1)
    messageRenders.length = 0
    mockChat.streamingContent = 'One two'
    rerender(<ChatMessageList messages={messages} allMessages={messages} />)
    expect(messageRenders).toEqual(['streaming'])
  })

  it('streams the reply inside the parts once they carry its text', () => {
    mockChat.streamingContent = 'Checking costs.'
    mockChat.streamingParts = [
      { kind: 'text', text: 'Checking costs.' },
      { kind: 'tool_call', id: 't1', name: 'cost_summary', args: '{}', status: 'running' },
    ]
    messageRenders.length = 0
    render(<ChatMessageList messages={[createMockMessage({ id: 'm1' })]} allMessages={[]} />)
    expect(messageRenders).not.toContain('streaming')
    mockChat.streamingContent = ''
    mockChat.streamingParts = []
  })

  it('leaves queued messages alone while the reply above them streams', () => {
    const messages = [createMockMessage({ id: 'q', role: 'user' })]
    const queued = [createMockMessage({ id: 'queued' })]
    const onRemoveQueued = vi.fn()
    const list = () => (
      <ChatMessageList
        messages={messages}
        allMessages={messages}
        queuedMessages={queued}
        onRemoveQueued={onRemoveQueued}
      />
    )
    mockChat.streamingContent = 'One'
    const { rerender } = render(list())
    messageRenders.length = 0
    mockChat.streamingContent = 'One two'
    rerender(list())
    expect(messageRenders).toEqual(['streaming'])
  })

  it("takes the host's reply over the provider's, null included", () => {
    const messages = [createMockMessage({ id: 'q', role: 'user' })]
    mockChat.streamingContent = 'provider text'
    messageRenders.length = 0
    render(<ChatMessageList messages={messages} allMessages={messages} streamingMessage={null} />)
    expect(messageRenders).toEqual(['q'])
  })
})

describe('ChatMessageList with a field among the rows on a touch screen', () => {
  const coarse = { matches: true }

  beforeEach(() => {
    mockChat.isStreaming = false
    vi.stubGlobal('matchMedia', () => coarse)
    Element.prototype.scrollIntoView = vi.fn()
  })

  afterEach(() => {
    mockChat.isStreaming = true
    coarse.matches = true
    vi.unstubAllGlobals()
  })

  const renderWithField = () => {
    const messages = [createMockMessage({ id: 'ask', role: 'assistant' })]
    const { container, getByRole } = render(
      <ChatMessageList
        messages={messages}
        allMessages={messages}
        footer={<input aria-label="Your answer" />}
        inputElement={<textarea aria-label="Message" />}
      />,
    )
    return {
      dock: container.querySelector('[data-composer-dock]') as HTMLElement,
      field: getByRole('textbox', { name: 'Your answer' }),
      composer: getByRole('textbox', { name: 'Message' }),
    }
  }

  it('lets the composer scroll with the rows while the field has focus', () => {
    const { dock, field } = renderWithField()
    expect(dock).toHaveClass('sticky')

    act(() => field.focus())
    expect(dock).not.toHaveClass('sticky')

    act(() => field.blur())
    expect(dock).toHaveClass('sticky')
  })

  it('keeps the field in view as the keyboard resizes the view', () => {
    const { field } = renderWithField()
    act(() => field.focus())

    fireEvent(window, new Event('resize'))

    expect(field.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
  })

  it('keeps the composer stuck while its own box has focus', () => {
    const { dock, composer } = renderWithField()
    act(() => composer.focus())
    expect(dock).toHaveClass('sticky')
  })

  it('keeps the composer stuck with a mouse, which brings no keyboard', () => {
    coarse.matches = false
    const { dock, field } = renderWithField()
    act(() => field.focus())
    expect(dock).toHaveClass('sticky')
  })
})
