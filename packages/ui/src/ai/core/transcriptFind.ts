// Find in a transcript: where the text is, and where the query appears in it.
// ChatMessageList marks the messages and the composer docked over their foot,
// so the search never depends on how the list happens to be nested.
import type { ChatMessage as Message } from '../types'

const TRANSCRIPT = '[data-transcript]'
const COMPOSER_DOCK = '[data-composer-dock]'

export const MAX_MATCHES = 1000

const BLOCKS =
  'address,article,aside,blockquote,dd,details,div,dl,dt,figcaption,figure,footer,form,h1,h2,h3,h4,h5,h6,header,li,main,nav,ol,p,pre,section,summary,table,td,th,tr,ul'
// Text a reader can't see on screen: a form field's value isn't the DOM's
// text, and sr-only text is rendered but clipped away.
const SKIP = 'script,style,noscript,textarea,input,select,svg,.sr-only'
// The same by tag name, read as the walk passes each element rather than looked up from each
// text node: a long turn holds thousands of them.
const BLOCK_TAGS = new Set(BLOCKS.split(','))
const SKIP_TAGS = new Set(SKIP.split(',').filter((s) => !s.startsWith('.')))

interface TextSegment {
  node: Text
  start: number
}

/** The text a reader sees in an element, with where each of its text nodes starts in it. */
export interface CollectedText {
  text: string
  segments: TextSegment[]
}

/** The query's words in order, across any run of whitespace, in any case. */
export function findPattern(query: string): RegExp | null {
  const words = query.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) {
    return null
  }
  return new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'giu')
}

/** One string of the visible text, with a line break between blocks so a word
 *  can't run from one paragraph into the next. */
export function collectText(scope: Element): CollectedText {
  const segments: TextSegment[] = []
  let text = ''
  let lastBlock: Element | null = null
  const visit = (el: Element, block: Element | null) => {
    let shown: boolean | undefined
    for (let node = el.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const child = node as Element
        if (!SKIP_TAGS.has(child.localName) && !child.classList.contains('sr-only')) {
          visit(child, BLOCK_TAGS.has(child.localName) ? child : block)
        }
        continue
      }
      const data = node.nodeType === Node.TEXT_NODE ? (node as Text).data : ''
      if (!data) {
        continue
      }
      shown ??= el.checkVisibility?.({ visibilityProperty: true }) ?? true
      if (!shown) {
        continue
      }
      if (segments.length > 0 && block !== lastBlock) {
        text += '\n'
      }
      lastBlock = block
      segments.push({ node: node as Text, start: text.length })
      text += data
    }
  }
  if (!scope.closest(SKIP)) {
    visit(scope, scope.closest(BLOCKS))
  }
  return { text, segments }
}

function locate(segments: TextSegment[], offset: number): TextSegment | undefined {
  let lo = 0
  let hi = segments.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if ((segments[mid]?.start ?? 0) <= offset) {
      lo = mid
    } else {
      hi = mid - 1
    }
  }
  return segments[lo]
}

/** Each place the query appears in collected text, in reading order, up to max. */
export function rangesIn({ text, segments }: CollectedText, query: string, max: number): Range[] {
  const pattern = findPattern(query)
  const doc = segments[0]?.node.ownerDocument
  if (!pattern || !doc) {
    return []
  }
  const ranges: Range[] = []
  for (const match of text.matchAll(pattern)) {
    if (ranges.length >= max) {
      break
    }
    const start = match.index
    const end = start + match[0].length
    // A match starts and ends on a word, never on a line break between blocks.
    const first = locate(segments, start)
    const last = locate(segments, end - 1)
    if (!first || !last) {
      continue
    }
    const range = doc.createRange()
    range.setStart(first.node, start - first.start)
    range.setEnd(last.node, end - last.start)
    ranges.push(range)
  }
  return ranges
}

/** Each place the query appears in scope's visible text, in reading order,
 *  up to MAX_MATCHES. */
export function findRanges(scope: Element, query: string): Range[] {
  return rangesIn(collectText(scope), query, MAX_MATCHES)
}

/** The text a reader sees in scope, as find reads it. */
export function visibleText(scope: Element): string {
  return collectText(scope).text
}

/** How many times the query appears in text, up to max. */
export function countMatches(text: string, query: string, max: number): number {
  const pattern = findPattern(query)
  if (!pattern || max <= 0) {
    return 0
  }
  let count = 0
  for (const _ of text.matchAll(pattern)) {
    count++
    if (count === max) {
      break
    }
  }
  return count
}

/** The messages under root, without the composer that scrolls with them. */
export function transcriptOf(root: Element | null): Element | null {
  return root?.querySelector(TRANSCRIPT) ?? null
}

/** The message row a node is in, of those under scope. */
export function rowOf(node: Node | null | undefined, scope: Element): HTMLElement | null {
  const el = node instanceof Element ? node : (node?.parentElement ?? null)
  const row = el?.closest<HTMLElement>('[data-row]') ?? null
  return row && scope.contains(row) ? row : null
}

// How far in from the side of a box that scrolls sideways a match is brought.
const INLINE_ROOM = 16

/** Scrolls each box between a match and the transcript that scrolls sideways, innermost first, so
 *  all of the match is in it with room either side, or its start for one wider than the box. */
function revealInline(range: Range, from: Element, log: Element): void {
  for (let box: Element | null = from; box && box !== log; box = box.parentElement) {
    if (box.scrollWidth <= box.clientWidth) {
      continue
    }
    const { overflowX } = getComputedStyle(box)
    if (overflowX !== 'auto' && overflowX !== 'scroll') {
      continue
    }
    const rect = range.getBoundingClientRect()
    const start = box.getBoundingClientRect().left + box.clientLeft
    const room = Math.max(0, Math.min(INLINE_ROOM, (box.clientWidth - rect.width) / 2))
    const left = rect.left - (start + room)
    const right = rect.right - (start + box.clientWidth - room)
    if (left < 0) {
      box.scrollLeft += left
    } else if (right > 0) {
      box.scrollLeft += Math.min(left, right)
    }
  }
}

/** Brings a match into the part of the transcript the composer doesn't cover,
 *  a third of the way down, so the reader can read on from it. */
export function revealRange(range: Range): void {
  const element = range.startContainer.parentElement
  element?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  const log = element?.closest('[role="log"]')
  if (!element || !log || typeof range.getBoundingClientRect !== 'function') {
    return
  }
  // The element is what the match's text is in: a line of code, a long comment or a table's cell
  // can be wider than the box that scrolls it sideways, and `nearest` lines that up by its start,
  // short of a match further along it.
  revealInline(range, element, log)
  const box = log.getBoundingClientRect()
  const dock = log.querySelector(COMPOSER_DOCK)
  const bottom = dock ? dock.getBoundingClientRect().top : box.bottom
  const rect = range.getBoundingClientRect()
  if (rect.top < box.top + 16 || rect.bottom > bottom - 16) {
    log.scrollTop += rect.top - box.top - (bottom - box.top) / 3
  }
}

// Fields of a message or a part that say what it is rather than what it says.
const NOT_TEXT = new Set([
  'id',
  'parentId',
  'conversationId',
  'toolCallId',
  'kind',
  'role',
  'status',
  'timestamp',
  'startedAt',
  'expiresAt',
  'retryAt',
  'parts',
])
// Parts a run of calls is made of, which the view folds into the row of the message it ends in.
const RUN_PARTS = new Set(['tool_call', 'reasoning', 'approval'])

const storedOf = new WeakMap<object, string[]>()
const heldBy = new WeakMap<object, { query: string; holds: boolean }>()
let compiled: { query: string; pattern: RegExp | null } = { query: '', pattern: null }

/** Each string value in value, decoded. */
function values(value: unknown, out: string[], depth = 0): void {
  if (typeof value === 'string') {
    out.push(value)
  } else if (value && typeof value === 'object' && depth < 16) {
    for (const v of Array.isArray(value) ? value : Object.values(value)) {
      values(v, out, depth + 1)
    }
  }
}

/** What a host stored of a message or a part, as a server's search of its history reads it: its
 *  text, a call's arguments in their values and its result, a decision's words, pastes. */
function stored(value: object): string[] {
  let found = storedOf.get(value)
  if (found) {
    return found
  }
  const strings: string[] = []
  const walk = (v: unknown, key: string, depth: number) => {
    if (typeof v === 'string') {
      if (key !== 'args') {
        strings.push(v)
        return
      }
      try {
        values(JSON.parse(v), strings)
      } catch {
        strings.push(v)
      }
    } else if (v && typeof v === 'object' && depth < 16 && !('$$typeof' in v)) {
      for (const [k, inner] of Array.isArray(v)
        ? v.map((x) => [key, x] as const)
        : Object.entries(v)) {
        if (!NOT_TEXT.has(k)) {
          walk(inner, k, depth + 1)
        }
      }
    }
  }
  walk(value, '', 0)
  found = strings
  storedOf.set(value, found)
  return found
}

function holds(value: object, query: string, pattern: RegExp): boolean {
  const known = heldBy.get(value)
  if (known?.query === query) {
    return known.holds
  }
  const held = stored(value).some((text) => pattern.test(text))
  heldBy.set(value, { query, holds: held })
  return held
}

/** Whether what a host stored of the message at `at` holds the query as find reads it, in any
 *  case as Unicode folds it: a server's search of the same history finds no message this doesn't.
 *  A message continuing the one before also holds what the run of calls that ends in it holds. */
export function storedHolds(messages: Message[], at: number, query: string): boolean {
  if (compiled.query !== query) {
    const words = findPattern(query)
    compiled = { query, pattern: words ? new RegExp(words.source, 'iu') : null }
  }
  const { pattern } = compiled
  const message = messages[at]
  if (!pattern || !message) {
    return false
  }
  if (
    holds(message, query, pattern) ||
    (message.parts ?? []).some((p) => holds(p, query, pattern))
  ) {
    return true
  }
  for (let i = at; i > 0 && messages[i]?.continues; i--) {
    const before = messages[i - 1]?.parts ?? []
    let j = before.length - 1
    for (; j >= 0 && RUN_PARTS.has(before[j]?.kind ?? ''); j--) {
      if (holds(before[j] as object, query, pattern)) {
        return true
      }
    }
    if (j >= 0) {
      break
    }
  }
  return false
}
