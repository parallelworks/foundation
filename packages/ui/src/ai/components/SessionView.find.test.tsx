// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type ComponentProps, type CSSProperties, useEffect, useState } from 'react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockCheckVisibility } from '../../test/visibility'
import { FIND_IN_TRANSCRIPT_EVENT } from '../core/events'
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

// The composer's own words must never count as matches.
vi.mock('./ChatInput', () => ({
  __esModule: true,
  default: () => <div data-testid="composer">composer timeout</div>,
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
  chat.stopStreaming.mockReset()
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

const count = () => screen.getByTestId('transcript-find-count')
const current = () => highlights.get('transcript-find-current')?.ranges

describe('SessionView find', () => {
  it('opens on Ctrl+F with the field focused, and on the host event', () => {
    const { unmount } = render(<Session />)
    expect(screen.queryByTestId('transcript-find')).not.toBeInTheDocument()
    expect(openFind()).toHaveFocus()
    unmount()

    render(<Session />)
    act(() => {
      document.dispatchEvent(new Event(FIND_IN_TRANSCRIPT_EVENT))
    })
    expect(screen.getByTestId('transcript-find')).toBeInTheDocument()
  })

  it('leaves Ctrl+F alone without find, or once something else took it', () => {
    const { rerender } = render(<Session find={false} />)
    expect(fireEvent.keyDown(document, { key: 'f', ctrlKey: true })).toBe(true)
    expect(screen.queryByTestId('transcript-find')).not.toBeInTheDocument()

    rerender(<Session />)
    const takeIt = (e: KeyboardEvent) => e.preventDefault()
    document.addEventListener('keydown', takeIt, { capture: true })
    fireEvent.keyDown(document, { key: 'f', ctrlKey: true })
    fireEvent.keyDown(document, { key: 'F', ctrlKey: true, shiftKey: true })
    document.removeEventListener('keydown', takeIt, { capture: true })
    expect(screen.queryByTestId('transcript-find')).not.toBeInTheDocument()
  })

  it('leaves Ctrl+F, Ctrl+G and the host event to the page while the host keeps the view mounted and hidden', () => {
    const view = (style: CSSProperties) => (
      <div style={style}>
        <Session />
      </div>
    )
    const { rerender } = render(view({}))
    fireEvent.change(openFind(), { target: { value: 'timeout' } })
    rerender(view({ visibility: 'hidden' }))
    expect(fireEvent.keyDown(document.body, { key: 'g', ctrlKey: true })).toBe(true)
    expect(count()).toHaveTextContent('1 of 2')

    rerender(view({}))
    fireEvent.click(screen.getByRole('button', { name: 'Close find' }))
    rerender(view({ display: 'none' }))
    expect(fireEvent.keyDown(document, { key: 'f', ctrlKey: true })).toBe(true)
    act(() => {
      document.dispatchEvent(new Event(FIND_IN_TRANSCRIPT_EVENT))
    })
    expect(screen.queryByTestId('transcript-find')).not.toBeInTheDocument()
  })

  it('counts and paints the matches in the messages, not in the composer', () => {
    render(<Session />)
    fireEvent.change(openFind(), { target: { value: 'TIMEOUT' } })
    expect(count()).toHaveTextContent('1 of 2')
    expect(current()?.map((r) => r.toString())).toEqual(['timeout'])
    expect(highlights.get('transcript-find')?.ranges).toHaveLength(1)
  })

  it('steps through matches, wrapping at the ends', () => {
    render(<Session />)
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(count()).toHaveTextContent('2 of 2')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(count()).toHaveTextContent('1 of 2')
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(count()).toHaveTextContent('2 of 2')
    fireEvent.click(screen.getByRole('button', { name: 'Previous match' }))
    expect(count()).toHaveTextContent('1 of 2')
    fireEvent.keyDown(document.body, { key: 'g', ctrlKey: true })
    expect(count()).toHaveTextContent('2 of 2')
  })

  it('says so when nothing matches, and offers no steps', () => {
    render(<Session />)
    fireEvent.change(openFind(), { target: { value: 'nowhere' } })
    expect(count()).toHaveTextContent('No results')
    expect(screen.getByRole('button', { name: 'Next match' })).toBeDisabled()
    expect(current()).toBeUndefined()
  })

  it('closes on Escape without stopping the running turn', () => {
    const onStop = vi.fn()
    render(<Session turn={{ running: true, onStop }} />)
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByTestId('transcript-find')).not.toBeInTheDocument()
    expect(onStop).not.toHaveBeenCalled()
    expect(highlights.size).toBe(0)
  })

  it('finds again as the transcript grows, keeping the current match', async () => {
    const { rerender } = render(<Session />)
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    rerender(
      <Session
        messages={[
          ...messages,
          { id: 'u2', role: 'user', content: 'Raise the timeout?', parentId: 'a1' },
        ]}
      />,
    )
    await waitFor(() => expect(count()).toHaveTextContent('2 of 3'))
  })

  it("leaves another view's matches painted when a view without find comes and goes", () => {
    render(<Session />)
    fireEvent.change(openFind(), { target: { value: 'timeout' } })
    const other = render(<Session sessionKey="s2" find={false} />)
    other.unmount()
    expect(current()?.map((r) => r.toString())).toEqual(['timeout'])
  })

  it("leaves another view's matches painted when a view whose find painted goes as it finds", () => {
    // The view goes in the commit that draws what the other found: it clears what it painted
    // before the other paints, not after.
    function Views() {
      const [finding, setFinding] = useState(false)
      const [first, setFirst] = useState(true)
      useEffect(() => {
        if (finding) {
          setFirst(false)
        }
      }, [finding])
      return (
        <>
          {first && <Session />}
          <div onChangeCapture={() => setFinding(true)}>
            <Session sessionKey="s2" />
          </div>
        </>
      )
    }
    render(<Views />)
    act(() => {
      document.dispatchEvent(new Event(FIND_IN_TRANSCRIPT_EVENT))
    })
    const [gone, staying] = screen.getAllByRole('textbox', { name: 'Find in conversation' })
    fireEvent.change(gone as HTMLElement, { target: { value: 'timeout' } })
    expect(current()?.map((r) => r.toString())).toEqual(['timeout'])

    fireEvent.change(staying as HTMLElement, { target: { value: 'redirect' } })

    expect(screen.getAllByRole('textbox', { name: 'Find in conversation' })).toHaveLength(1)
    expect(current()?.map((r) => r.toString())).toEqual(['redirect'])
  })

  // Turns of 99 notes each: the list draws the last of them, and the first turn
  // asks about the login test.
  const notes = (n: number): Message['parts'] =>
    Array.from({ length: 99 }, (_, i) => ({ kind: 'text' as const, text: `note ${n}.${i}` }))
  const long: Message[] = [
    messages[0] as Message,
    ...[0, 1, 2, 3].flatMap((n): Message[] => [
      { id: `q${n}`, role: 'user', content: `Step ${n}` },
      { id: `r${n}`, role: 'assistant', parts: notes(n) },
    ]),
  ]
  const drawnRows = () => document.querySelectorAll('[data-transcript] [data-row]').length

  it('finds in turns too far back for the list to have drawn them, and draws the turn to show it', async () => {
    render(<Session messages={long} />)
    expect(screen.queryByText(/login test/)).not.toBeInTheDocument()

    fireEvent.change(openFind(), { target: { value: 'login' } })

    await waitFor(() => expect(count()).toHaveTextContent('1 of 1'))
    await waitFor(() => expect(current()?.map((r) => r.toString())).toEqual(['login']))
    expect(screen.getByText(/login test/)).toBeInTheDocument()
  })

  it('counts the matches in turns it does not draw without drawing them all', async () => {
    render(<Session messages={long} />)
    const drawnAtFirst = drawnRows()

    fireEvent.change(openFind(), { target: { value: 'note' } })

    await waitFor(() => expect(count()).toHaveTextContent(/^\d+ of 396$/))
    expect(drawnRows()).toBeLessThan(long.length)
    expect(drawnRows()).toBeLessThanOrEqual(drawnAtFirst + 2)
  })

  it('says more may match while it is still reading the turns it does not draw', async () => {
    render(<Session messages={long} />)

    fireEvent.change(openFind(), { target: { value: 'note' } })

    expect(count()).not.toHaveTextContent(/^\d+ of \d+$/)
    await waitFor(() => expect(count()).toHaveTextContent(/\+$/))
    await waitFor(() => expect(count()).toHaveTextContent(/^\d+ of 396$/))
  })

  it('draws the turn of a match it steps to', async () => {
    render(<Session messages={long} />)
    const input = openFind()
    fireEvent.change(input, { target: { value: 'Step' } })
    // Only the last turn is drawn, so the match shown is its prompt's, the last of four.
    await waitFor(() => expect(count()).toHaveTextContent('4 of 4'))
    expect(screen.queryByText('Step 0')).not.toBeInTheDocument()

    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(count()).toHaveTextContent('1 of 4'))
    await waitFor(() => expect(current()?.[0]?.startContainer.textContent).toBe('Step 0'))
  })

  it('finds in a slice of a long reply the list does not draw, and draws the slice to show it', async () => {
    const parts: Message['parts'] = Array.from({ length: 300 }, (_, i) => ({
      kind: 'text' as const,
      text: i === 3 ? 'The pelican config sets the retry.' : `note ${i}`,
    }))
    render(
      <Session
        messages={[
          { id: 'q1', role: 'user', content: 'Read the configs' },
          { id: 'r1', role: 'assistant', parts },
        ]}
      />,
    )
    expect(screen.queryByText(/pelican/)).not.toBeInTheDocument()

    fireEvent.change(openFind(), { target: { value: 'pelican' } })

    await waitFor(() => expect(count()).toHaveTextContent(/^1 of 1$/))
    await waitFor(() => expect(current()?.map((r) => r.toString())).toEqual(['pelican']))
    expect(screen.getByText(/pelican/)).toBeInTheDocument()
  })

  it('keeps the query to search again when reopened', () => {
    render(<Session />)
    fireEvent.change(openFind(), { target: { value: 'redirect' } })
    fireEvent.click(screen.getByRole('button', { name: 'Close find' }))
    expect(openFind()).toHaveValue('redirect')
    expect(count()).toHaveTextContent('1 of 1')
  })
})

describe('SessionView find while a long session opens', () => {
  // Laid out from the first frame, the view 600px tall and each row 400px, so the list opens on
  // the last turn and draws the two above it over the frames after.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    const isLog = (el: Element) => el.getAttribute('role') === 'log'
    Object.defineProperties(HTMLElement.prototype, {
      clientHeight: {
        configurable: true,
        get(this: HTMLElement) {
          return isLog(this) ? 600 : 0
        },
      },
      scrollHeight: {
        configurable: true,
        get(this: HTMLElement) {
          return isLog(this) ? this.querySelectorAll('[data-row]').length * 400 : 0
        },
      },
    })
  })
  afterEach(() => {
    for (const key of ['clientHeight', 'scrollHeight']) {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key]
    }
    vi.useRealTimers()
  })

  // Six turns of 32 notes: the view opens on the last, then draws the two above it a step at a
  // time. The prompts of turns 1 and 4 name the pelican config.
  const session: Message[] = Array.from({ length: 6 }, (_, i): Message[] => [
    {
      id: `q${i + 1}`,
      role: 'user',
      content: i + 1 === 1 || i + 1 === 4 ? `Read the pelican config ${i + 1}` : `Step ${i + 1}`,
    },
    {
      id: `r${i + 1}`,
      role: 'assistant',
      parts: Array.from({ length: 32 }, (_, n) => ({
        kind: 'text' as const,
        text: `note ${i + 1}.${n}`,
      })),
    },
  ]).flat()

  it('finds in turns it has yet to draw, and draws the one of each match it steps to', async () => {
    render(<Session messages={session} />)
    expect(screen.getByText('Step 6')).toBeInTheDocument()
    expect(screen.queryByText(/config 4/)).not.toBeInTheDocument()
    const input = openFind()

    fireEvent.change(input, { target: { value: 'pelican' } })

    await waitFor(() => expect(count()).toHaveTextContent('2 of 2'))
    await waitFor(() => expect(current()?.[0]?.startContainer.textContent).toMatch(/config 4$/))

    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(count()).toHaveTextContent('1 of 2'))
    await waitFor(() => expect(current()?.[0]?.startContainer.textContent).toMatch(/config 1$/))
    // The frames the list asked for as it opened draw nothing over the match.
    for (let i = 0; i < 5; i++) {
      act(() => {
        vi.advanceTimersToNextFrame()
      })
    }
    expect(screen.getByText('Read the pelican config 1')).toBeInTheDocument()
    expect(current()?.[0]?.startContainer.textContent).toMatch(/config 1$/)
  })
})
