// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useCallback, useMemo, useRef, useState } from 'react'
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

type Answer = { page: Message[]; more: boolean } | 'fail'

/** A host whose server matches text the view doesn't show, such as a call's folded output or its
 *  arguments: each time it is asked, once the test answers for it, it loads the page the script
 *  gives that ask, which may hold no match the view shows, or fails to load. */
function Scripted({
  loaded,
  script,
  asked,
  newer = [],
}: {
  loaded: Message[]
  script: Answer[]
  asked: Asked[]
  /** Messages that arrived since, after those loaded. */
  newer?: Message[]
}) {
  const [earlier, setMessages] = useState(loaded)
  const messages = useMemo(() => [...earlier, ...newer], [earlier, newer])
  const findEarlier = useCallback(
    (query: string, signal: AbortSignal) =>
      new Promise<boolean>((resolve, reject) => {
        const step = script[asked.length]
        const answer = () => {
          if (!step || step === 'fail') {
            reject(new Error('could not load'))
            return
          }
          if (step.page.length > 0) {
            setMessages((m) => [...step.page, ...m])
          }
          resolve(step.more)
        }
        asked.push({ query, signal, answer })
      }),
    [asked, script],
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function openFind() {
  fireEvent.keyDown(document, { key: 'f', ctrlKey: true })
  return screen.getByRole('textbox', { name: 'Find in conversation' })
}

const count = () => screen.getByTestId('transcript-find-count')
const currentRow = () =>
  highlights
    .get('transcript-find-current')
    ?.ranges[0]?.startContainer.parentElement?.closest<HTMLElement>('[data-row]')?.dataset['row']

/** The count and the row painted current each time the count changes, read before anything
 *  else runs: what the browser could paint as the count changes. */
function watchCount() {
  const seen: string[] = []
  const observer = new MutationObserver(() => seen.push(`${count().textContent} ${currentRow()}`))
  observer.observe(count(), { childList: true, characterData: true, subtree: true })
  return { seen, stop: () => observer.disconnect() }
}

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

  it('paints the match it lands on once the host answers as the count names it', async () => {
    const asked: Asked[] = []
    render(
      <Scripted
        loaded={turn(3, 'Timeout three')}
        script={[
          { page: [], more: true },
          { page: turn(1, 'Timeout one'), more: false },
        ]}
        asked={asked}
      />,
    )
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })
    await answer(asked, 1)
    await waitFor(() => expect(count()).toHaveTextContent(/^1 of 1\+$/))
    expect(currentRow()).toBe('u3')

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    const watched = watchCount()
    await answer(asked, 2)
    await waitFor(() => expect(count()).toHaveTextContent(/^1 of 2$/))
    watched.stop()

    expect(watched.seen.at(-1)).toBe('1 of 2 u1')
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

  it('asks again while what the host loads shows no match, and lands on the first that does', async () => {
    const asked: Asked[] = []
    const script: Answer[] = [
      { page: turn(2, 'Read the logs'), more: true },
      { page: turn(1, 'Ran the tests'), more: true },
      { page: turn(0, 'The timeout was the cause'), more: true },
    ]
    const { rerender } = render(
      <Scripted loaded={turn(3, 'Why so slow?')} script={script} asked={asked} />,
    )
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })

    await answer(asked, 1)
    await waitFor(() => expect(asked).toHaveLength(2))
    expect(count()).toHaveTextContent(/^$/)
    // One ask at a time, however often the reader presses.
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    await act(() => sleep(400))
    expect(asked).toHaveLength(2)

    await answer(asked, 2)
    await answer(asked, 3)
    await waitFor(() => expect(count()).toHaveTextContent(/^1 of 1\+$/))
    expect(currentRow()).toBe('u0')
    // A match shows, so the host loads nothing more until the reader steps back past it, though
    // the transcript changing finds again.
    rerender(
      <Scripted
        loaded={turn(3, 'Why so slow?')}
        script={script}
        asked={asked}
        newer={turn(4, 'Anything else?')}
      />,
    )
    await act(() => sleep(400))
    expect(asked).toHaveLength(3)
    expect(count()).toHaveTextContent(/^1 of 1\+$/)
  })

  it('says nothing matches once the host, asked again, says no earlier message does', async () => {
    const asked: Asked[] = []
    render(
      <Scripted
        loaded={turn(3, 'Why so slow?')}
        script={[
          { page: turn(2, 'Read the logs'), more: true },
          { page: turn(1, 'Ran the tests'), more: false },
        ]}
        asked={asked}
      />,
    )
    fireEvent.change(openFind(), { target: { value: 'timeout' } })

    await answer(asked, 1)
    await waitFor(() => expect(asked).toHaveLength(2))
    expect(count()).toHaveTextContent(/^$/)
    await answer(asked, 2)

    await waitFor(() => expect(count()).toHaveTextContent('No results'))
    await act(() => sleep(400))
    expect(asked).toHaveLength(2)
    expect(count()).toHaveTextContent('No results')
  })

  it('asks again on Previous while nothing matches, after a load that failed', async () => {
    const asked: Asked[] = []
    render(
      <Scripted
        loaded={turn(3, 'Why so slow?')}
        script={['fail', { page: turn(2, 'The timeout was the cause'), more: false }]}
        asked={asked}
      />,
    )
    fireEvent.change(openFind(), { target: { value: 'timeout' } })
    await answer(asked, 1)

    // A host that couldn't load is not asked again on its own, round and round.
    await act(() => sleep(400))
    expect(asked).toHaveLength(1)
    expect(count()).toHaveTextContent(/^$/)
    expect(screen.getByRole('button', { name: 'Next match' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Previous match' }))

    await waitFor(() => expect(asked).toHaveLength(2))
    await answer(asked, 2)
    await waitFor(() => expect(count()).toHaveTextContent(/^1 of 1$/))
    expect(currentRow()).toBe('u2')
  })

  it('asks again on Shift+Enter while nothing matches, after an answer that loaded nothing', async () => {
    const asked: Asked[] = []
    render(
      <Scripted
        loaded={turn(3, 'Why so slow?')}
        script={[
          { page: [], more: true },
          { page: turn(2, 'The timeout was the cause'), more: true },
        ]}
        asked={asked}
      />,
    )
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })
    await answer(asked, 1)

    await act(() => sleep(400))
    expect(asked).toHaveLength(1)
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })

    await waitFor(() => expect(asked).toHaveLength(2))
    await answer(asked, 2)
    await waitFor(() => expect(count()).toHaveTextContent(/^1 of 1\+$/))
    expect(currentRow()).toBe('u2')
  })

  it('steps back round to the end past more matches than it counts, once the host says none are earlier', async () => {
    const asked: Asked[] = []
    render(
      <Scripted
        loaded={[{ id: 'u3', role: 'user', content: 'timeout '.repeat(1001) }]}
        script={[
          { page: [], more: true },
          { page: [], more: false },
        ]}
        asked={asked}
      />,
    )
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })
    await answer(asked, 1)
    await waitFor(() => expect(count()).toHaveTextContent(/^1 of 1,?000\+$/))

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    await answer(asked, 2)

    await waitFor(() => expect(count()).toHaveTextContent(/^1,?000 of 1,?000\+$/))
  })

  it('takes a press that arrives as the host answers as part of the step back under way', async () => {
    const asked: Asked[] = []
    render(
      <Scripted
        loaded={turn(3, 'Timeout three')}
        script={[
          { page: turn(2, 'Read the logs'), more: true },
          { page: turn(1, 'Timeout one'), more: false },
        ]}
        asked={asked}
      />,
    )
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })
    await answer(asked, 1)
    await waitFor(() => expect(count()).toHaveTextContent(/^1 of 1\+$/))

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    await waitFor(() => expect(asked).toHaveLength(2))
    // Pressed again before find has searched what the answer loaded: the step back it is
    // finishing lands on the match it loaded, rather than this press wrapping round to the end.
    // Pressed in the same task as the answer: on a slow machine, find's search 200 ms after it
    // can come before a press sent once the answer's act ends.
    await act(async () => {
      asked[1]?.answer()
      await Promise.resolve()
      fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    })

    await waitFor(() => expect(count()).toHaveTextContent(/^1 of 2$/))
    expect(currentRow()).toBe('u1')
    await act(() => sleep(300))
    expect(currentRow()).toBe('u1')
  })

  it('keeps stepping back through pages that show no match, from one press', async () => {
    const asked: Asked[] = []
    render(
      <Scripted
        loaded={turn(3, 'A timeout here')}
        script={[
          { page: turn(2, 'Read the logs'), more: true },
          { page: turn(1, 'Ran the tests'), more: true },
          { page: turn(0, 'The first timeout'), more: false },
        ]}
        asked={asked}
      />,
    )
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })
    await answer(asked, 1)
    await waitFor(() => expect(count()).toHaveTextContent(/^1 of 1\+$/))
    expect(currentRow()).toBe('u3')
    // What the pause loaded shows no match, but one shows already: find waits for the reader.
    await act(() => sleep(400))
    expect(asked).toHaveLength(1)

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    await answer(asked, 2)
    await answer(asked, 3)

    await waitFor(() => expect(count()).toHaveTextContent(/^1 of 2$/))
    expect(currentRow()).toBe('u0')
    expect(asked).toHaveLength(3)
  })

  it('asks the host nothing without a way to', async () => {
    render(
      <SessionView sessionKey="s1" messages={turn(3, 'Why the timeout?')} onSend={vi.fn()} find />,
    )

    fireEvent.change(openFind(), { target: { value: 'timeout' } })

    expect(count()).toHaveTextContent(/^1 of 1$/)
  })
})
