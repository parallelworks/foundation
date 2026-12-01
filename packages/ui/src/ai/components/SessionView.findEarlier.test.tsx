// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useCallback, useRef, useState } from 'react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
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
})

const turn = (n: number, ask: string): Message[] => [
  { id: `u${n}`, role: 'user', content: ask },
  { id: `a${n}`, role: 'assistant', content: `Looked into it (${n}).` },
]

interface Asked {
  query: string
  signal: AbortSignal
  answer: () => void
}

/** A host that loaded the end of a session and keeps the pages before it on
 *  its server: asked about a query, it loads every page back to the newest
 *  that matches once the test answers for it. */
function Host({
  loaded,
  earlier,
  asked,
}: {
  loaded: Message[]
  earlier: Message[][]
  asked: Asked[]
}) {
  const [messages, setMessages] = useState(loaded)
  const left = useRef(earlier)
  const findEarlier = useCallback(
    (query: string, signal: AbortSignal) =>
      new Promise<boolean>((resolve) => {
        const answer = () => {
          const matches = (page: Message[]) =>
            page.some((m) => m.content?.toLowerCase().includes(query.toLowerCase()))
          const newest = left.current.findLastIndex(matches)
          if (newest !== -1) {
            const arrived = left.current.slice(newest).flat()
            left.current = left.current.slice(0, newest)
            setMessages((m) => [...arrived, ...m])
          }
          resolve(left.current.some(matches))
        }
        asked.push({ query, signal, answer })
      }),
    [asked],
  )
  return (
    <SessionView
      sessionKey="s1"
      messages={messages}
      onSend={vi.fn()}
      find
      findEarlier={findEarlier}
    />
  )
}

function openFind() {
  fireEvent.keyDown(document, { key: 'f', ctrlKey: true })
  return screen.getByRole('textbox', { name: 'Find in conversation' })
}

const count = () => screen.getByTestId('transcript-find-count')
const currentRow = () =>
  highlights
    .get('transcript-find-current')
    ?.ranges[0]?.startContainer.parentElement?.closest<HTMLElement>('[data-row]')?.dataset['row']

async function answer(asked: Asked[], n: number) {
  await waitFor(() => expect(asked).toHaveLength(n))
  await act(async () => asked[n - 1]?.answer())
}

describe('SessionView find with history the host has not loaded', () => {
  it('counts what it has as more than it may be, and asks the host about the query', async () => {
    const asked: Asked[] = []
    render(
      <Host loaded={turn(3, 'Why the timeout? Another timeout.')} earlier={[]} asked={asked} />,
    )

    fireEvent.change(openFind(), { target: { value: 'timeout' } })

    expect(count()).toHaveTextContent('1 of 2+')
    await waitFor(() => expect(asked).toHaveLength(1))
    expect(asked[0]?.query).toBe('timeout')
    await answer(asked, 1)
    await waitFor(() => expect(count()).toHaveTextContent(/^1 of 2$/))
  })

  it('says nothing matches only once the host says no earlier message does', async () => {
    const asked: Asked[] = []
    render(<Host loaded={turn(3, 'Why the timeout?')} earlier={[]} asked={asked} />)

    fireEvent.change(openFind(), { target: { value: 'nowhere' } })

    expect(count()).toHaveTextContent(/^$/)
    await answer(asked, 1)
    await waitFor(() => expect(count()).toHaveTextContent('No results'))
  })

  it('keeps the match the reader is on as earlier matches arrive above it', async () => {
    const asked: Asked[] = []
    render(
      <Host
        loaded={[...turn(3, 'A timeout here'), ...turn(4, 'And a timeout there')]}
        earlier={[turn(1, 'The first timeout')]}
        asked={asked}
      />,
    )
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(count()).toHaveTextContent('2 of 2+')
    expect(currentRow()).toBe('u4')

    await answer(asked, 1)

    await waitFor(() => expect(count()).toHaveTextContent(/^3 of 3$/))
    expect(currentRow()).toBe('u4')
  })

  it('steps back past the earliest match it has by asking for the next, not by wrapping', async () => {
    const asked: Asked[] = []
    render(
      <Host
        loaded={turn(3, 'Timeout three')}
        earlier={[turn(1, 'Timeout one'), turn(2, 'Timeout two')]}
        asked={asked}
      />,
    )
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })
    await answer(asked, 1)
    await waitFor(() => expect(count()).toHaveTextContent('2 of 2+'))
    expect(currentRow()).toBe('u3')

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(count()).toHaveTextContent('1 of 2+')
    expect(currentRow()).toBe('u2')

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    await waitFor(() => expect(asked).toHaveLength(2))
    expect(count()).toHaveTextContent('1 of 2+')
    expect(currentRow()).toBe('u2')
    // Asked once for the next, however often the reader presses while it loads.
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(asked).toHaveLength(2)

    await answer(asked, 2)
    await waitFor(() => expect(count()).toHaveTextContent(/^1 of 3$/))
    expect(currentRow()).toBe('u1')

    // Every earlier match is here now, so it wraps as it always does.
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(count()).toHaveTextContent('3 of 3')
    expect(asked).toHaveLength(2)
  })

  it('steps back round to the end once the host says no earlier message matches', async () => {
    const asked: Asked[] = []
    render(<Host loaded={turn(3, 'A timeout, then a timeout')} earlier={[]} asked={asked} />)
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })
    expect(count()).toHaveTextContent('1 of 2+')

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    await waitFor(() => expect(asked).toHaveLength(1))
    expect(count()).toHaveTextContent('1 of 2+')

    await answer(asked, 1)
    await waitFor(() => expect(count()).toHaveTextContent(/^2 of 2$/))
    // The pause on the query has passed too, and the answer stands.
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)))
    expect(asked).toHaveLength(1)
    expect(count()).toHaveTextContent(/^2 of 2$/)
  })

  it('stops asking about a query the reader has moved on from', async () => {
    const asked: Asked[] = []
    render(<Host loaded={turn(3, 'Why the timeout?')} earlier={[]} asked={asked} />)
    const input = openFind()

    fireEvent.change(input, { target: { value: 'timeout' } })
    await waitFor(() => expect(asked).toHaveLength(1))
    fireEvent.change(input, { target: { value: 'timeouts' } })

    expect(asked[0]?.signal.aborted).toBe(true)
    await waitFor(() => expect(asked).toHaveLength(2))
    expect(asked[1]?.query).toBe('timeouts')
    fireEvent.click(screen.getByRole('button', { name: 'Close find' }))
    expect(asked[1]?.signal.aborted).toBe(true)
  })

  it('asks the host nothing without a way to', async () => {
    render(
      <SessionView sessionKey="s1" messages={turn(3, 'Why the timeout?')} onSend={vi.fn()} find />,
    )

    fireEvent.change(openFind(), { target: { value: 'timeout' } })

    expect(count()).toHaveTextContent(/^1 of 1$/)
  })
})
