// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { type ComponentProps, useRef } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockCheckVisibility } from '../../test/visibility'
import { createTextIndex } from '../core/textIndex'
import type { ChatMessage as Message } from '../types'
import SessionView from './SessionView'
import { type FindSource, TranscriptFindBar, useTranscriptFind } from './TranscriptFind'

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
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const messages: Message[] = [
  { id: 'u1', role: 'user', content: 'Why does the login test hit a timeout?' },
  { id: 'a1', role: 'assistant', content: 'The timeout comes from the redirect.', parentId: 'u1' },
]

function Session(props: Partial<ComponentProps<typeof SessionView>>) {
  return <SessionView sessionKey="s1" messages={messages} onSend={vi.fn()} find {...props} />
}

function openFind() {
  fireEvent.keyDown(document, { key: 'f', ctrlKey: true })
  return screen.getByRole('textbox', { name: 'Find in conversation' })
}

/** Types text into the field a key at a time, as a reader does. */
function type(input: HTMLElement, text: string) {
  const from = (input as HTMLInputElement).value
  for (let i = 1; i <= text.length; i++) {
    fireEvent.change(input, { target: { value: from + text.slice(0, i) } })
  }
}

const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms)
  })

// A change to the transcript reaches find through a mutation observer, whose records arrive as a microtask.
const observed = () => act(async () => {})

/** Lets the list read the turns it doesn't draw, a batch per step, for `ms`. */
function read(ms: number) {
  for (let t = 0; t < ms; t += 10) {
    wait(10)
  }
}

const count = () => screen.getByTestId('transcript-find-count')
const current = () => highlights.get('transcript-find-current')?.ranges.map((r) => r.toString())

// Turns of 99 notes each: the list draws the last of them, and only the first asks about the login test.
const notes = (n: number): Message['parts'] =>
  Array.from({ length: 99 }, (_, i) => ({ kind: 'text' as const, text: `note ${n}.${i}` }))
const long: Message[] = [
  messages[0] as Message,
  ...[0, 1, 2, 3].flatMap((n): Message[] => [
    { id: `q${n}`, role: 'user', content: `Step ${n}` },
    { id: `r${n}`, role: 'assistant', parts: notes(n) },
  ]),
]

describe('SessionView find as the reader types', () => {
  it('searches once the reader pauses, not for each key, and says nothing until it has', () => {
    render(<Session />)
    const input = openFind()

    type(input, 'timeout')

    expect(count()).toHaveTextContent(/^$/)
    expect(current()).toBeUndefined()
    expect(screen.getByRole('button', { name: 'Next match' })).toBeDisabled()
    wait(299)
    expect(count()).toHaveTextContent(/^$/)
    wait(1)
    expect(count()).toHaveTextContent('1 of 2')
    expect(current()).toEqual(['timeout'])
  })

  it('counts a query that arrives whole at once, and goes to its match once the reader pauses', () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    render(<Session />)

    fireEvent.change(openFind(), { target: { value: 'redirect' } })

    expect(count()).toHaveTextContent('1 of 1')
    expect(current()).toEqual(['redirect'])
    expect(scrolled).not.toHaveBeenCalled()
    wait(300)
    expect(scrolled).toHaveBeenCalled()
  })

  it('draws the turn of a match it has not drawn only once the reader pauses', async () => {
    render(<Session messages={long} />)

    fireEvent.change(openFind(), { target: { value: 'login' } })
    // The list reads the turns it doesn't draw, and find counts them.
    read(250)

    expect(count()).toHaveTextContent('1 of 1')
    expect(screen.queryByText(/login test/)).not.toBeInTheDocument()
    wait(50)
    await observed()
    expect(screen.getByText(/login test/)).toBeInTheDocument()
    expect(current()).toEqual(['login'])
  })

  it('steps at once on Enter before the pause, and the pause leaves the match the reader stepped to', () => {
    render(<Session />)
    const input = openFind()
    type(input, 'timeout')

    fireEvent.keyDown(input, { key: 'Enter' })

    expect(count()).toHaveTextContent('2 of 2')
    wait(300)
    expect(count()).toHaveTextContent('2 of 2')
    expect(current()).toEqual(['timeout'])
    expect(highlights.get('transcript-find-current')?.ranges[0]?.startContainer.textContent).toBe(
      'The timeout comes from the redirect.',
    )

    // The matches of what the reader typed before don't stand for what they type now.
    type(input, 's')
    expect(count()).toHaveTextContent(/^$/)
    expect(current()).toBeUndefined()
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(count()).toHaveTextContent('No results')
  })

  it('steps back at once on Shift+Enter before the pause', () => {
    render(<Session />)
    const input = openFind()
    type(input, 'timeout')

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })

    expect(count()).toHaveTextContent('2 of 2')
  })

  it('searches nothing more once Escape closes it before the pause', () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    render(<Session />)
    const input = openFind()
    type(input, 'timeout')

    fireEvent.keyDown(input, { key: 'Escape' })
    wait(300)

    expect(highlights.size).toBe(0)
    expect(scrolled).not.toHaveBeenCalled()
  })

  it('finds which row each match is in without looking up from each match', () => {
    const lookups = (times: number) => {
      const many: Message[] = Array.from({ length: 20 }, (_, i) => ({
        id: `m${i}`,
        role: i % 2 ? 'assistant' : 'user',
        content: Array.from({ length: times }, () => 'a timeout').join(', '),
      }))
      const { unmount } = render(<Session messages={many} />)
      const input = openFind()
      const closest = vi.spyOn(Element.prototype, 'closest')
      fireEvent.change(input, { target: { value: 'timeout' } })
      expect(count()).toHaveTextContent(new RegExp(`of ${20 * times}$`))
      const calls = closest.mock.calls.length
      closest.mockRestore()
      unmount()
      return calls
    }

    expect(lookups(5)).toBe(lookups(1))
  })

  it('reads again only the reply that streams, as it grows', async () => {
    const seen: Element[] = []
    const check = Element.prototype.checkVisibility
    vi.spyOn(Element.prototype, 'checkVisibility').mockImplementation(function (
      this: Element,
      options,
    ) {
      seen.push(this)
      return check.call(this, options)
    })
    const reply = (content: string): Message => ({ id: 'streaming', role: 'assistant', content })
    const { rerender } = render(
      <Session
        streamingMessage={reply('Still looking.')}
        turn={{ running: true, onStop: vi.fn() }}
      />,
    )
    fireEvent.change(openFind(), { target: { value: 'timeout' } })
    expect(count()).toHaveTextContent('1 of 2')
    seen.length = 0

    rerender(
      <Session
        streamingMessage={reply('Still looking. The timeout is the retry.')}
        turn={{ running: true, onStop: vi.fn() }}
      />,
    )
    await observed()
    // A reply streaming in is read again at most every 200 ms, not for every token.
    wait(150)
    expect(count()).toHaveTextContent('1 of 2')
    wait(50)

    expect(count()).toHaveTextContent('1 of 3')
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.filter((el) => el.closest('[data-row]'))).toEqual([])
  })

  it('asks the host about earlier history at the same pause it searches', () => {
    const earlier = vi.fn(() => new Promise<boolean>(() => {}))
    render(<Session findEarlier={earlier} />)
    const input = openFind()

    type(input, 'timeout')
    wait(299)

    expect(earlier).not.toHaveBeenCalled()
    expect(count()).toHaveTextContent(/^$/)
    wait(1)
    expect(earlier).toHaveBeenCalledTimes(1)
    expect(earlier).toHaveBeenCalledWith('timeout', expect.any(AbortSignal))
    expect(count()).toHaveTextContent('1 of 2+')
  })
})

/** A transcript of two rows, the first holding a line the test can hide. */
function Rows({ hidden, tail }: { hidden: boolean; tail: string }) {
  const root = useRef<HTMLDivElement>(null)
  const find = useTranscriptFind(root, true)
  return (
    <div ref={root}>
      <TranscriptFindBar find={find} />
      <div data-transcript="">
        <div data-row="a">
          <p>timeout</p>
          <p style={hidden ? { display: 'none' } : undefined}>timeout</p>
        </div>
        <div data-row="b">
          <p>{tail}</p>
        </div>
      </div>
    </div>
  )
}

/** Find over messages the list doesn't draw, whose text the test sets in the index. */
function Undrawn({ source, tail }: { source: FindSource; tail?: string }) {
  const root = useRef<HTMLDivElement>(null)
  const find = useTranscriptFind(root, true, source)
  return (
    <div ref={root}>
      <TranscriptFindBar find={find} />
      <div data-transcript="">{tail && <p>{tail}</p>}</div>
    </div>
  )
}

describe('useTranscriptFind', () => {
  it('counts what the list reads at once while a reply streams in below', async () => {
    const index = createTextIndex()
    const message: Message = { id: 'm1', role: 'assistant', content: 'unread' }
    index.set(message, 'one timeout')
    const source: FindSource = { messages: [message], index, reveal: async () => {} }
    const { rerender } = render(<Undrawn source={source} tail="Still" />)
    fireEvent.change(openFind(), { target: { value: 'timeout' } })
    expect(count()).toHaveTextContent('1 of 1')

    rerender(<Undrawn source={source} tail="Still looking" />)
    await observed()
    act(() => index.set(message, 'one timeout, two timeouts'))
    wait(0)

    expect(count()).toHaveTextContent('1 of 2')
  })

  it('reads what the host loaded before asking it for more', async () => {
    const index = createTextIndex()
    const given: Message = { id: 'm2', role: 'assistant', content: 'unread' }
    index.set(given, 'nothing here')
    const answers: ((more: boolean) => void)[] = []
    const earlier = vi.fn(() => new Promise<boolean>((resolve) => answers.push(resolve)))
    const source = (messages: Message[]): FindSource => ({
      messages,
      index,
      reveal: async () => {},
      earlier,
    })
    const { rerender } = render(<Undrawn source={source([given])} />)
    fireEvent.change(openFind(), { target: { value: 'timeout' } })
    wait(300)
    expect(earlier).toHaveBeenCalledTimes(1)

    // The host loads a page the list hasn't read yet, and says more may match.
    const loaded: Message = { id: 'm1', role: 'assistant', content: 'unread' }
    rerender(<Undrawn source={source([loaded, given])} />)
    await act(async () => answers[0]?.(true))
    wait(1000)
    expect(earlier).toHaveBeenCalledTimes(1)
    expect(count()).toHaveTextContent(/^$/)

    act(() => index.set(loaded, 'the timeout'))
    wait(200)
    expect(count()).toHaveTextContent('1 of 1+')
    expect(earlier).toHaveBeenCalledTimes(1)
  })

  it('counts again a message the list read again, and for each query', async () => {
    const index = createTextIndex()
    const message: Message = { id: 'm1', role: 'assistant', content: 'unread' }
    index.set(message, 'one timeout')
    render(<Undrawn source={{ messages: [message], index, reveal: async () => {} }} />)
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })
    expect(count()).toHaveTextContent('1 of 1')

    act(() => index.set(message, 'one timeout, two timeouts'))
    // What the list reads counts at once: a host loading page after page waits on it.
    wait(0)
    expect(count()).toHaveTextContent('1 of 2')

    type(input, 's')
    wait(300)
    expect(count()).toHaveTextContent('1 of 1')
  })

  it('stops counting text a row hides, once it searches again', async () => {
    const { rerender } = render(<Rows hidden={false} tail="nothing yet" />)
    fireEvent.change(openFind(), { target: { value: 'timeout' } })
    expect(count()).toHaveTextContent('1 of 2')

    rerender(<Rows hidden tail="nothing yet" />)
    await observed()
    rerender(<Rows hidden tail="a timeout at last" />)
    await observed()
    wait(200)

    expect(count()).toHaveTextContent('1 of 2')
  })
})
