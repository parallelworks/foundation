// Find in a transcript: where the text is, and where the query appears in it.
// ChatMessageList marks the messages and the composer docked over their foot,
// so the search never depends on how the list happens to be nested.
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

/** Brings a match into the part of the transcript the composer doesn't cover,
 *  a third of the way down, so the reader can read on from it. */
export function revealRange(range: Range): void {
  const element = range.startContainer.parentElement
  // Nearest first, for a match in a code block that scrolls sideways.
  element?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  const log = element?.closest('[role="log"]')
  if (!log || typeof range.getBoundingClientRect !== 'function') {
    return
  }
  const box = log.getBoundingClientRect()
  const dock = log.querySelector(COMPOSER_DOCK)
  const bottom = dock ? dock.getBoundingClientRect().top : box.bottom
  const rect = range.getBoundingClientRect()
  if (rect.top < box.top + 16 || rect.bottom > bottom - 16) {
    log.scrollTop += rect.top - box.top - (bottom - box.top) / 3
  }
}
