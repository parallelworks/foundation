// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type ComponentProps, useState } from 'react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockCheckVisibility } from '../../test/visibility'
import type { ChatMessage as Message, StreamingStore } from '../types'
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

// Only the list reads the provider's stream, so each call is a render of the list.
const listRenders = vi.fn()
const composerRenders = vi.fn()
const drawn: string[] = []

vi.mock('../core/ChatProvider', () => ({
  useChat: () => chat,
  useChatStream: () => {
    listRenders()
    return chat
  },
  useChatModelName: () => undefined,
}))

vi.mock('./ChatInput', () => ({
  __esModule: true,
  default: () => {
    composerRenders()
    return <div data-testid="composer" />
  },
}))

vi.mock('./agent/AgentMessageParts', () => ({
  __esModule: true,
  default: ({ message }: { message: Message }) => {
    drawn.push(message.id)
    return <p>{(message.parts ?? []).map((p) => (p.kind === 'text' ? p.text : '')).join(' ')}</p>
  },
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

const writeText = vi.fn(async (_text: string) => {})

let restoreVisibility: () => void
beforeAll(() => {
  vi.stubGlobal('Highlight', FakeHighlight)
  vi.stubGlobal('CSS', { highlights: new Map() })
  vi.stubGlobal('ClipboardItem', undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  restoreVisibility = mockCheckVisibility()
})
afterAll(() => {
  vi.unstubAllGlobals()
  restoreVisibility()
})
beforeEach(() => {
  drawn.length = 0
  listRenders.mockClear()
  composerRenders.mockClear()
  writeText.mockClear()
})

const call = {
  kind: 'tool_call' as const,
  id: 't1',
  name: 'ReadFile',
  args: '{"path":"a.ts"}',
  status: 'ok' as const,
  result: 'out',
}
const asked: Message = { id: 'u1', role: 'user', content: 'Why does the login test fail?' }
const worked: Message = { id: 'a1', role: 'assistant', parts: [call], parentId: 'u1' }
const messages = [asked, worked]

const partsReply = (text: string): Message => ({
  id: 'streaming',
  role: 'assistant',
  parts: [{ kind: 'text', text }],
})
const contentReply = (text: string): Message => ({
  id: 'streaming',
  role: 'assistant',
  content: text,
})

function createStore(initial: Message | null) {
  let reply = initial
  const listeners = new Set<() => void>()
  const store: StreamingStore & { set: (next: Message | null) => void } = {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => reply,
    set: (next) => {
      reply = next
      for (const listener of listeners) {
        listener()
      }
    },
  }
  return store
}

type Props = Partial<ComponentProps<typeof SessionView>>

/** A host that streams its reply one way or the other, and a way to send it the next frame. */
function streamingHost(mode: 'prop' | 'store', first: Message | null) {
  const store = createStore(first)
  let setReply: (next: Message | null) => void = () => {}
  function Host(props: Props) {
    const [reply, set] = useState(first)
    setReply = set
    return (
      <SessionView
        sessionKey="s1"
        messages={messages}
        onSend={vi.fn()}
        {...(mode === 'store' ? { streamingStore: store } : { streamingMessage: reply })}
        {...props}
      />
    )
  }
  const stream = (next: Message | null) =>
    act(() => (mode === 'store' ? store.set(next) : setReply(next)))
  return { Host, stream }
}

function setDimensions(el: HTMLElement, scrollHeight: number, clientHeight: number) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight })
}

describe('SessionView with a reply streamed through a store', () => {
  it('draws each frame in the reply alone: the list, the composer and the turns before it stay', () => {
    const { Host, stream } = streamingHost('store', partsReply('Looking'))
    render(<Host turn={{ running: true, onStop: () => {} }} composer={{}} />)
    expect(drawn).toEqual(['a1', 'streaming'])
    const list = listRenders.mock.calls.length
    const composer = composerRenders.mock.calls.length

    drawn.length = 0
    stream(partsReply('Looking at it'))
    stream(partsReply('Looking at it now'))

    expect(screen.getByText('Looking at it now')).toBeInTheDocument()
    expect(drawn).toEqual(['streaming', 'streaming'])
    expect(listRenders).toHaveBeenCalledTimes(list)
    expect(composerRenders).toHaveBeenCalledTimes(composer)
  })

  it('redraws the list once a reply starts or ends, not for its frames', () => {
    const { Host, stream } = streamingHost('store', null)
    render(<Host turn={{ running: true, onStop: () => {} }} />)
    const before = listRenders.mock.calls.length

    stream(partsReply('Looking'))
    const started = listRenders.mock.calls.length
    expect(started).toBeGreaterThan(before)
    expect(screen.getByText('Looking')).toBeInTheDocument()

    stream(partsReply('Looking at it'))
    expect(listRenders).toHaveBeenCalledTimes(started)

    stream(null)
    expect(listRenders.mock.calls.length).toBeGreaterThan(started)
    expect(screen.queryByText('Looking at it')).not.toBeInTheDocument()
  })
})

describe.each(['prop', 'store'] as const)(
  'SessionView with a reply streamed through a %s',
  (mode) => {
    it('finds what streams in after find opened', async () => {
      const { Host, stream } = streamingHost(mode, contentReply('Reading the test'))
      render(<Host turn={{ running: true, onStop: () => {} }} find />)
      fireEvent.keyDown(document, { key: 'f', ctrlKey: true })
      fireEvent.change(screen.getByRole('textbox', { name: 'Find in conversation' }), {
        target: { value: 'redirect' },
      })
      const count = screen.getByTestId('transcript-find-count')
      expect(count).toHaveTextContent('No results')

      stream(contentReply('Reading the test: the redirect waits, and the redirect fails'))

      await waitFor(() => expect(count).toHaveTextContent(/^\d of 2$/))
    })

    it('follows the reply as it grows while the reader sits at the bottom', () => {
      const { Host, stream } = streamingHost(mode, contentReply('a'))
      render(<Host turn={{ running: true, onStop: () => {} }} />)
      const thread = screen.getByRole('log')
      setDimensions(thread, 1000, 400)
      thread.scrollTop = 600
      fireEvent.scroll(thread)

      setDimensions(thread, 1200, 400)
      stream(contentReply('ab'))

      expect(thread.scrollTop).toBe(1200)
    })

    it('renders the list no more than the frames ask while it follows them', () => {
      const { Host, stream } = streamingHost(mode, contentReply('a'))
      render(<Host turn={{ running: true, onStop: () => {} }} />)
      const thread = screen.getByRole('log')
      setDimensions(thread, 1000, 400)
      thread.scrollTop = 600
      fireEvent.scroll(thread)
      const before = listRenders.mock.calls.length

      for (let i = 1; i <= 6; i++) {
        setDimensions(thread, 1000 + i * 100, 400)
        stream(contentReply(`a${'b'.repeat(i)}`))
        // The browser reports the scroll that followed the frame.
        fireEvent.scroll(thread)
      }

      expect(thread.scrollTop).toBe(1600)
      expect(listRenders.mock.calls.length - before).toBe(mode === 'prop' ? 6 : 0)
    })

    it('copies the reply as it stands at the latest frame', async () => {
      const { Host, stream } = streamingHost(mode, contentReply('The redirect'))
      render(<Host />)

      stream(contentReply('The redirect waits on the hero image.'))
      const copies = screen.getAllByRole('button', { name: 'Copy message' })
      fireEvent.click(copies.at(-1) as HTMLElement)

      await waitFor(() =>
        expect(writeText).toHaveBeenCalledWith('The redirect waits on the hero image.'),
      )
    })

    it('drops the working line once the reply starts', () => {
      const { Host, stream } = streamingHost(mode, null)
      render(<Host workingIndicator turn={{ running: true, onStop: () => {} }} />)
      expect(screen.getByText('Thinking…')).toBeInTheDocument()

      stream(contentReply('Looking'))
      expect(screen.queryByText('Thinking…')).not.toBeInTheDocument()
      expect(screen.getByRole('log')).toHaveAttribute('aria-busy', 'true')
    })
  },
)
