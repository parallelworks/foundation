// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { load } from '../../components/codeHighlight'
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

class FakeHighlight {
  ranges: Range[]
  priority = 0
  constructor(...ranges: Range[]) {
    this.ranges = ranges
  }
}
const highlights = new Map<string, FakeHighlight>()

// Each row is this tall, one under another; the view shows three.
const ROW = 200
const VIEW = 600
// Every character is this wide. A code block's lines start past its padding and line numbers, a
// diff's past the column of its signs, and a table's cells are each as wide as their text and their
// padding, and no narrower than a column.
const CH = 8
const PAD = 16
const GUTTER = 40
const SIGN = 16
const CELL = 12
const COLUMN = 144

interface Screen {
  width: number
  /** Where the boxes in a reply that scroll sideways start, and how much of them shows. */
  boxLeft: number
  box: number
}
const PHONE: Screen = { width: 430, boxLeft: 36, box: 358 }
const DESKTOP: Screen = { width: 1440, boxLeft: 336, box: 768 }
let shape = PHONE

const isLog = (el: Element) => el.getAttribute('role') === 'log'
const isBox = (el: Element) =>
  (el.classList.contains('overflow-auto') || el.classList.contains('overflow-x-auto')) &&
  !!el.closest('[data-transcript]')
const boxOf = (node: Node) => {
  for (let el = node.parentElement; el; el = el.parentElement) {
    if (isBox(el)) {
      return el
    }
  }
  return null
}
const rowsOf = (log: Element) => [...log.querySelectorAll('[data-transcript] > [data-row]')]
const scrolled = new WeakMap<Element, number>()
const scrolledLeft = new WeakMap<Element, number>()
// What scrolled sideways other than a box in a reply, such as the transcript or the page.
let sideways: Element[] = []

/** The text a line shows before `node`, or before `offset` into it: sr-only text takes no room. */
function before(line: Element, node: Node, offset = 0): number {
  const shown = (text: Node) => !text.parentElement?.closest('.sr-only')
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
  let n = 0
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    if (text === node) {
      return n + offset
    }
    if (node !== line && node.contains(text)) {
      return n
    }
    n += shown(text) ? (text as Text).data.length : 0
  }
  return n
}
const width = (el: Element) => before(el, el, Number.POSITIVE_INFINITY) * CH

const CODE_LINE = 'code > span > span'
const DIFF_LINE = '.overflow-x-auto > div > span:last-child'

/** The line of text a node is on: a line of code or of a diff, or a table's cell. */
const lineOf = (node: Node) =>
  (node instanceof Element ? node : node.parentElement)?.closest(
    `td, th, ${CODE_LINE}, ${DIFF_LINE}`,
  ) ?? null

function columns(table: HTMLTableElement): number[] {
  const widths: number[] = []
  for (const row of table.rows) {
    for (const cell of row.cells) {
      widths[cell.cellIndex] = Math.max(widths[cell.cellIndex] ?? COLUMN, width(cell) + 2 * CELL)
    }
  }
  return widths
}

/** Where a cell starts in its table, and how wide it is. */
function cellAt(cell: HTMLTableCellElement) {
  const widths = columns(cell.closest('table') as HTMLTableElement)
  const x = widths.slice(0, cell.cellIndex).reduce((sum, w) => sum + w, 0)
  return { x, width: widths[cell.cellIndex] ?? COLUMN }
}

/** How wide all a box's content is. */
function contentWidth(box: Element): number {
  const table = box.querySelector('table')
  if (table) {
    return columns(table).reduce((sum, w) => sum + w, 0)
  }
  const diff = [...box.querySelectorAll(DIFF_LINE)]
  if (diff.length > 0) {
    return SIGN + Math.max(0, ...diff.map(width)) + CELL
  }
  const lines = [...box.querySelectorAll(CODE_LINE)]
  return 2 * PAD + GUTTER + Math.max(0, ...lines.map(width))
}

function lineStart(line: Element): number {
  if (line instanceof HTMLTableCellElement) {
    return cellAt(line).x + CELL
  }
  return line.matches(DIFF_LINE) ? SIGN : PAD + GUTTER
}

/** Where a node is along the content of the box it is in: from where it starts, how wide it is. */
function along(el: Element, box: Element): { x: number; width: number } {
  if (el instanceof HTMLTableCellElement) {
    return cellAt(el)
  }
  const line = lineOf(el)
  if (line) {
    return { x: lineStart(line) + before(line, el) * CH, width: width(el) }
  }
  if (el.matches('code, code > span')) {
    return { x: PAD, width: contentWidth(box) - 2 * PAD }
  }
  return { x: 0, width: contentWidth(box) }
}

/** Where an element is on the screen. Down the view, a row is where its place among those drawn
 *  puts it, what is in a row is as tall as the row, and the composer is at the view's foot. Across,
 *  a box in a reply that scrolls sideways holds its content as wide as it is, and everything else
 *  is as wide as the screen. */
function rectOf(el: Element): DOMRect {
  const rect = (left: number, w: number, top: number, height: number) =>
    ({ left, right: left + w, width: w, top, bottom: top + height, height }) as DOMRect
  const across = (): [number, number] => {
    if (isBox(el)) {
      return [shape.boxLeft, shape.box]
    }
    const box = boxOf(el)
    if (!box) {
      return [0, shape.width]
    }
    const { x, width: w } = along(el, box)
    return [shape.boxLeft + x - box.scrollLeft, w]
  }
  const log = el.closest('[role="log"]')
  if (!log) {
    return rect(0, shape.width, 0, 0)
  }
  if (el === log) {
    return rect(0, shape.width, 0, VIEW)
  }
  if (el.closest('[data-composer-dock]')) {
    return rect(0, shape.width, VIEW, 0)
  }
  const at = scrolled.get(log) ?? 0
  const row = el.closest('[data-transcript] > [data-row]')
  const top = row ? rowsOf(log).indexOf(row) * ROW - at : -at
  return rect(...across(), top, row ? ROW : 0)
}

/** Where a range is on the screen: across, from its first character to its last. */
function rangeRect(range: Range): DOMRect {
  const row = rectOf(range.startContainer.parentElement ?? document.body)
  const box = boxOf(range.startContainer)
  const start = lineOf(range.startContainer)
  const end = lineOf(range.endContainer)
  if (!box || !start || !end) {
    return row
  }
  const left =
    shape.boxLeft +
    lineStart(start) +
    before(start, range.startContainer, range.startOffset) * CH -
    box.scrollLeft
  const right =
    shape.boxLeft +
    lineStart(end) +
    before(end, range.endContainer, range.endOffset) * CH -
    box.scrollLeft
  return { ...row, left, right, width: right - left } as DOMRect
}

/** How far CSSOM View's `nearest` scrolls a box to bring an element into it, along one axis. */
function nearest(start: number, end: number, boxStart: number, boxEnd: number): number {
  const size = end - start
  const room = boxEnd - boxStart
  if (start < boxStart && end > boxEnd) {
    return 0
  }
  if ((start < boxStart && size < room) || (end > boxEnd && size > room)) {
    return start - boxStart
  }
  if ((start < boxStart && size > room) || (end > boxEnd && size < room)) {
    return end - boxEnd
  }
  return 0
}

/** scrollIntoView as a browser runs it, for the `nearest` alignment find asks for: each box the
 *  element is in that scrolls, innermost first, by the element's own box. */
function scrollIntoView(this: Element, options?: boolean | ScrollIntoViewOptions) {
  if (typeof options !== 'object' || options.block !== 'nearest' || options.inline !== 'nearest') {
    return
  }
  for (let box = this.parentElement; box; box = box.parentElement) {
    const el = rectOf(this)
    if (isLog(box)) {
      box.scrollTop += nearest(el.top, el.bottom, 0, VIEW)
    } else if (isBox(box)) {
      box.scrollLeft += nearest(el.left, el.right, shape.boxLeft, shape.boxLeft + shape.box)
    }
  }
}

let restoreVisibility: () => void
const sheet = document.createElement('style')
beforeAll(async () => {
  vi.stubGlobal('Highlight', FakeHighlight)
  vi.stubGlobal('CSS', { highlights })
  restoreVisibility = mockCheckVisibility()
  // The boxes that scroll sideways, as the page's stylesheet makes them.
  sheet.textContent = '.overflow-auto, .overflow-x-auto { overflow-x: auto; }'
  document.head.append(sheet)
  // The renderer and Go's colors, loaded up front, so a reply draws colored at once.
  await import('../../components/MarkdownImpl')
  await load('go')
}, 30_000)
afterAll(() => {
  vi.unstubAllGlobals()
  restoreVisibility()
  sheet.remove()
})
beforeEach(() => {
  highlights.clear()
  sideways = []
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  const height = (el: Element) => rowsOf(el).length * ROW
  const within = (el: Element, y: number) => Math.max(0, Math.min(y, height(el) - VIEW))
  const reach = (el: Element) => Math.max(0, contentWidth(el) - shape.box)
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
        return isLog(this) ? height(this) : 0
      },
    },
    scrollTop: {
      configurable: true,
      get(this: HTMLElement) {
        return isLog(this) ? within(this, scrolled.get(this) ?? 0) : 0
      },
      set(this: HTMLElement, y: number) {
        if (isLog(this)) {
          scrolled.set(this, within(this, y))
        }
      },
    },
    clientWidth: {
      configurable: true,
      get(this: HTMLElement) {
        return isBox(this) ? shape.box : isLog(this) ? shape.width : 0
      },
    },
    scrollWidth: {
      configurable: true,
      get(this: HTMLElement) {
        return isBox(this) ? shape.box + reach(this) : isLog(this) ? shape.width : 0
      },
    },
    scrollLeft: {
      configurable: true,
      get(this: HTMLElement) {
        return isBox(this) ? Math.max(0, Math.min(scrolledLeft.get(this) ?? 0, reach(this))) : 0
      },
      set(this: HTMLElement, x: number) {
        if (isBox(this)) {
          scrolledLeft.set(this, Math.max(0, Math.min(x, reach(this))))
        } else if (x !== 0) {
          sideways.push(this)
        }
      },
    },
    getBoundingClientRect: {
      configurable: true,
      value(this: HTMLElement) {
        return rectOf(this)
      },
    },
  })
  Element.prototype.scrollIntoView = scrollIntoView
  Range.prototype.getBoundingClientRect = function (this: Range) {
    return rangeRect(this)
  }
})
afterEach(() => {
  for (const key of [
    'clientHeight',
    'scrollHeight',
    'scrollTop',
    'clientWidth',
    'scrollWidth',
    'scrollLeft',
    'getBoundingClientRect',
  ]) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key]
  }
  delete (Range.prototype as Partial<Range>).getBoundingClientRect
  Element.prototype.scrollIntoView = () => {}
  vi.useRealTimers()
})

// `pelican` three times in a reply: at the start of a comment wider than any screen, at the end of
// another, and at the end of a link in a table's last column.
const REPLY = `The reader waits for the daemon:

\`\`\`go
// pelican: the daemon writes the session file only once the handshake that opens the conversation has finished, so read it after
func readSession(ctx context.Context, id string) (*Session, error) {
\tdata, err := os.ReadFile(sessionPath(id)) // the file is written whole and never appended to, so a reader sees all of the old one or the new pelican
\tif err != nil {
\t\treturn nil, err
\t}
\treturn parse(data)
}
\`\`\`

| Run | Result | Report |
|---|---|---|
| 48213 | passed | https://ci.example.com/runs/48213/coverage/internal/handlers/sessions/transcript_reader_resumes_pelican.html |
`

/** Five turns of a prompt and a short reply, then a prompt and `REPLY`, and a turn that edits a
 *  file, adding a line with `pelican` at the end of a comment wider than any screen. */
function session(): Message[] {
  return [
    ...Array.from({ length: 5 }, (_, i): Message[] => [
      { id: `u${i + 1}`, role: 'user', content: `Step ${i + 1}` },
      { id: `a${i + 1}`, role: 'assistant', content: `Done ${i + 1}.` },
    ]).flat(),
    { id: 'u6', role: 'user', content: 'How does the reader know the file is whole?' },
    { id: 'a6', role: 'assistant', content: REPLY },
    { id: 'u7', role: 'user', content: 'Say so where it reads it.' },
    {
      id: 'a7',
      role: 'assistant',
      content: null,
      parts: [
        {
          kind: 'tool_call',
          id: 'edit-1',
          name: 'EditFile',
          status: 'ok',
          args: JSON.stringify({
            file_path: 'internal/session/reader.go',
            old_string: '\treturn parse(data)',
            new_string:
              '\t// the daemon renames the file into place only once it is whole, so a reader never sees half of what the pelican wrote\n\treturn parse(data)',
          }),
          result: 'Edited internal/session/reader.go',
        },
        { kind: 'text', text: 'Done.' },
      ],
    },
  ]
}

/** Lets frames pass until the list has drawn and let go of all it means to. */
function frames() {
  for (let i = 0; i < 100 && vi.getTimerCount() > 0; i++) {
    act(() => {
      vi.advanceTimersToNextFrame()
    })
  }
}

const count = () => screen.getByTestId('transcript-find-count')
const log = () => screen.getByRole('log')

// How far clear of the sides of the box it scrolls in a match is to be read at ease.
const ROOM = 16

/** The current match as the reader sees it: its text, what it is in, and whether all of it is on
 *  the screen, in the view above the composer and inside the box it scrolls in, clear of its
 *  sides. Null when no match is painted. */
function shown() {
  const range = highlights.get('transcript-find-current')?.ranges[0]
  if (!range || range.collapsed || !range.startContainer.isConnected) {
    return null
  }
  const { top, bottom, left, right } = range.getBoundingClientRect()
  const box = boxOf(range.startContainer)
  const edge = box?.getBoundingClientRect()
  const at = range.startContainer.parentElement
  return {
    text: range.toString(),
    in: at?.closest('td') ? 'table' : at?.closest(DIFF_LINE) ? 'diff' : box ? 'code' : 'prose',
    inView:
      top >= 0 &&
      bottom <= VIEW &&
      left >= 0 &&
      right <= shape.width &&
      (!edge || (left >= edge.left + ROOM && right <= edge.right - ROOM)),
  }
}

/** Opens find on `pelican` once the last turns are drawn, at the first match. */
async function findPelican() {
  render(<SessionView sessionKey="s1" messages={session()} onSend={vi.fn()} find />)
  frames()
  fireEvent.keyDown(document, { key: 'f', ctrlKey: true })
  const input = screen.getByRole('textbox', { name: 'Find in conversation' })
  fireEvent.change(input, { target: { value: 'pelican' } })
  await waitFor(() => expect(count()).toHaveTextContent(/^1 of 4$/))
  await waitFor(() => expect(shown()).toEqual({ text: 'pelican', in: 'code', inView: true }))
  frames()
  return input
}

const enter = (input: HTMLElement, shiftKey = false) => {
  act(() => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey, bubbles: true }))
  })
  frames()
}

describe.each([
  ['a phone', PHONE],
  ['a desktop', DESKTOP],
])('SessionView find in a box that scrolls sideways, on %s', (_, screenShape) => {
  beforeEach(() => {
    shape = screenShape
  })

  it('scrolls a wide code block to a match far along a line', async () => {
    const input = await findPelican()
    const block = boxOf(
      highlights.get('transcript-find-current')?.ranges[0]?.startContainer as Node,
    )

    enter(input)

    expect(count()).toHaveTextContent(/^2 of 4$/)
    expect(shown()).toEqual({ text: 'pelican', in: 'code', inView: true })
    expect(block?.scrollLeft).toBeGreaterThan(0)
    expect(sideways).toEqual([])
  })

  it('scrolls a wide table to a match far along its last column', async () => {
    const input = await findPelican()
    enter(input)
    enter(input)

    expect(count()).toHaveTextContent(/^3 of 4$/)
    expect(shown()).toEqual({ text: 'pelican', in: 'table', inView: true })
    expect(sideways).toEqual([])
  })

  it('steps back round to a match far along a line an edit added, scrolling its diff', async () => {
    const input = await findPelican()

    enter(input, true)

    expect(count()).toHaveTextContent(/^4 of 4$/)
    expect(shown()).toEqual({ text: 'pelican', in: 'diff', inView: true })
    expect(sideways).toEqual([])
  })

  it('scrolls a code block back to a match at the start of a line the reader scrolled past', async () => {
    const input = await findPelican()
    const block = boxOf(
      highlights.get('transcript-find-current')?.ranges[0]?.startContainer as Node,
    )
    enter(input)
    expect(count()).toHaveTextContent(/^2 of 4$/)
    // The reader scrolls the block on to the end of its longest line.
    act(() => {
      if (block) {
        block.scrollLeft = block.scrollWidth
      }
    })

    enter(input, true)

    expect(count()).toHaveTextContent(/^1 of 4$/)
    expect(shown()).toEqual({ text: 'pelican', in: 'code', inView: true })
    expect(log().scrollLeft).toBe(0)
    expect(sideways).toEqual([])
  })
})
