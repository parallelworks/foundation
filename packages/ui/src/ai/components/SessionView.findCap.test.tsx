// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockCheckVisibility } from '../../test/visibility'
import { createTextIndex, type TextIndex } from '../core/textIndex'
import type { ChatMessage as Message } from '../types'
import { type FindSource, TranscriptFindBar, useTranscriptFind } from './TranscriptFind'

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

const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms)
  })
const settled = () => act(async () => {})

/** A conversation of which the view draws one row, `drawn`, with the messages above and below it
 *  out of sight, their text read into the index. */
function Transcript({ source, drawn }: { source: FindSource; drawn: Message }) {
  const root = useRef<HTMLDivElement>(null)
  const find = useTranscriptFind(root, true, source)
  return (
    <div ref={root}>
      <TranscriptFindBar find={find} />
      <div data-transcript="">
        <div data-row={drawn.id}>
          <p>{drawn.content}</p>
        </div>
      </div>
    </div>
  )
}

const unread = (id: string): Message => ({ id, role: 'assistant', content: 'out of sight' })

// 750 matches in each of two messages above the row drawn, two in it, and 750 in each of two below.
function conversation(index: TextIndex) {
  const above = [unread('b1'), unread('b2')]
  const drawn: Message = { id: 'm2', role: 'assistant', content: 'a timeout, then a timeout' }
  const below = [unread('c1'), unread('c2')]
  for (const m of [...above, ...below]) {
    index.set(m, 'timeout '.repeat(750))
  }
  const reveal = vi.fn(async (_id: string) => {})
  const source: FindSource = { messages: [...above, drawn, ...below], index, reveal }
  return { source, drawn, reveal, above }
}

function openFind() {
  fireEvent.keyDown(document, { key: 'f', ctrlKey: true })
  return screen.getByRole('textbox', { name: 'Find in conversation' })
}

const count = () => screen.getByTestId('transcript-find-count')
const current = () => highlights.get('transcript-find-current')?.ranges[0]
const others = () => highlights.get('transcript-find')?.ranges ?? []
const inDrawnRow = (range: Range | undefined) =>
  range?.startContainer.parentElement?.closest<HTMLElement>('[data-row]')?.dataset['row']

const press = (input: HTMLElement, times: number, shiftKey = false) => {
  for (let i = 0; i < times; i++) {
    fireEvent.keyDown(input, { key: 'Enter', shiftKey })
  }
}

describe('useTranscriptFind past 1,000 matches', () => {
  it('keeps the matches nearest the view, so those on screen are shown, and says more may match', () => {
    const { source, drawn } = conversation(createTextIndex())
    render(<Transcript source={source} drawn={drawn} />)

    fireEvent.change(openFind(), { target: { value: 'timeout' } })

    expect(count()).toHaveTextContent(/^\d[\d,]* of 1,000\+$/)
    expect(inDrawnRow(current())).toBe('m2')
    expect(current()?.startOffset).toBe(2)
    expect(others().filter((r) => inDrawnRow(r) === 'm2')).toHaveLength(1)
  })

  it('steps past the last match it keeps to the next, and back again', async () => {
    const { source, drawn, reveal } = conversation(createTextIndex())
    render(<Transcript source={source} drawn={drawn} />)
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })
    wait(300)
    await settled()
    expect(inDrawnRow(current())).toBe('m2')

    // Half the 1,000 kept lie past the row's first match: the 500th step is past the last of them.
    press(input, 499)
    await settled()
    expect(reveal).toHaveBeenLastCalledWith('c1')
    expect(count()).toHaveTextContent(/^1,000 of 1,000\+$/)
    reveal.mockClear()
    press(input, 1)
    await settled()
    expect(reveal).toHaveBeenLastCalledWith('c1')
    expect(count()).toHaveTextContent(/^501 of 1,000\+$/)

    press(input, 500, true)
    await settled()
    expect(inDrawnRow(current())).toBe('m2')
    expect(current()?.startOffset).toBe(2)
  })

  it('keeps the match the reader is on, without scrolling, as more matches arrive above it', async () => {
    const index = createTextIndex()
    const { source, drawn, above } = conversation(index)
    render(<Transcript source={source} drawn={drawn} />)
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })
    wait(300)
    await settled()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(current()?.startOffset).toBe(18)
    const counted = count().textContent
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')

    act(() => index.set(above[0] as Message, 'timeout '.repeat(900)))
    wait(200)
    await settled()

    expect(inDrawnRow(current())).toBe('m2')
    expect(current()?.startOffset).toBe(18)
    expect(count().textContent).toBe(counted)
    expect(scrolled).not.toHaveBeenCalled()
  })

  it('steps back past the first match it keeps to the one before, rather than asking for earlier history', async () => {
    const index = createTextIndex()
    const { source, drawn, reveal } = conversation(index)
    const earlier = vi.fn(() => new Promise<boolean>(() => {}))
    render(<Transcript source={{ ...source, earlier }} drawn={drawn} />)
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })
    wait(300)
    await settled()
    earlier.mockClear()

    // The row's first match is the 501st kept: 500 steps back reach the first kept.
    press(input, 500, true)
    await settled()
    expect(reveal).toHaveBeenLastCalledWith('b2')
    reveal.mockClear()
    press(input, 1, true)
    await settled()

    expect(earlier).not.toHaveBeenCalled()
    expect(reveal).toHaveBeenLastCalledWith('b2')
  })

  it('counts and steps as before under 1,000 matches', () => {
    const index = createTextIndex()
    const above = unread('b1')
    index.set(above, 'timeout '.repeat(10))
    const drawn: Message = { id: 'm2', role: 'assistant', content: 'a timeout, then a timeout' }
    const source: FindSource = { messages: [above, drawn], index, reveal: async () => {} }
    render(<Transcript source={source} drawn={drawn} />)
    const input = openFind()

    fireEvent.change(input, { target: { value: 'timeout' } })

    expect(count()).toHaveTextContent(/^11 of 12$/)
    press(input, 2)
    expect(count()).toHaveTextContent(/^1 of 12$/)
    press(input, 1, true)
    expect(count()).toHaveTextContent(/^12 of 12$/)
  })
})

/** Rows the view draws, with no messages out of sight. */
function Rows({ rows }: { rows: Message[] }) {
  const root = useRef<HTMLDivElement>(null)
  const find = useTranscriptFind(root, true)
  return (
    <div ref={root}>
      <TranscriptFindBar find={find} />
      <div data-transcript="">
        {rows.map((m) => (
          <div key={m.id} data-row={m.id}>
            <p>{m.content}</p>
          </div>
        ))}
      </div>
    </div>
  )
}

describe('useTranscriptFind finding again', () => {
  it("keeps to a row's last match once the row matches fewer times than the match it was on", async () => {
    const rows = (first: string): Message[] => [
      { id: 'm1', role: 'assistant', content: first },
      { id: 'm2', role: 'assistant', content: 'a timeout' },
    ]
    const { rerender } = render(<Rows rows={rows('a timeout, then a timeout')} />)
    const input = openFind()
    fireEvent.change(input, { target: { value: 'timeout' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(inDrawnRow(current())).toBe('m1')
    expect(current()?.startOffset).toBe(18)

    rerender(<Rows rows={rows('a timeout')} />)
    await settled()
    wait(200)

    expect(count()).toHaveTextContent(/^1 of 2$/)
    expect(inDrawnRow(current())).toBe('m1')
  })
})
