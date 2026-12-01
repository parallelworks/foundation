import {
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { fieldBox } from '../../components/fieldBox'
import { IconButton } from '../../components/IconButton'
import { cx } from '../../cx'
import { ChevronDownIcon, ChevronUpIcon, CloseIcon, SearchIcon } from '../../icons'
import { useChatConfig } from '../core/config'
import { FIND_IN_TRANSCRIPT_EVENT } from '../core/events'
import { listenWhileShown, onScreen } from '../core/onScreen'
import type { TextIndex } from '../core/textIndex'
import {
  type CollectedText,
  collectText,
  countMatches,
  findPattern,
  MAX_MATCHES,
  rangesIn,
  revealRange,
  transcriptOf,
} from '../core/transcriptFind'
import type { ChatMessage as Message } from '../types'
import { isMac } from '../utils'

// The ::highlight() names ai.css paints.
const MATCHES = 'transcript-find'
const CURRENT = 'transcript-find-current'

/** A match: a range in a message the list draws, or the k-th match in the
 *  text of one it doesn't, which gets its range once that message is drawn. */
interface Hit {
  id: string | null
  k: number
  range: Range | null
  /** Above the messages drawn, among them, or below them. */
  where: 'before' | 'drawn' | 'after'
}

interface Found {
  hits: Hit[]
  current: number
  /** More may match than counted: a message not read yet, or the cap. */
  more: boolean
  /** A message the list hasn't read yet. */
  unread: boolean
}

const NONE: Found = { hits: [], current: 0, more: false, unread: false }

/** What find searches beyond what the list draws: every message of the
 *  conversation, the text the list read of those it doesn't draw, and a way
 *  to draw one. */
export interface FindSource {
  messages: Message[]
  index: TextIndex
  reveal: (messageId: string) => Promise<void>
  /** For history the host has not loaded: loads every page from the first message it gave
   *  back to the newest earlier one that matches the query, adding them to `messages`, and
   *  resolves to whether earlier messages may match still. Find asks once the reader pauses
   *  on a query, again as they step back past the earliest match it has, and again while what
   *  the host loaded shows no match; the signal aborts once they change the query or close find. */
  earlier?: ((query: string, signal: AbortSignal) => Promise<boolean>) | undefined
}

// How long the reader pauses on a query typed a key at a time before find searches for it, goes
// to its match and asks the host about earlier history: each key would otherwise search a long
// transcript and draw the turn of a match the next key moves away from.
const PAUSE_MS = 300

/** What the host said of earlier history for a query: still asking, may hold more matches, or holds none. */
interface Earlier {
  query: string
  state: 'asking' | 'more' | 'none'
  controller: AbortController
  /** The first message given when find asked: one the host's answer moved has loaded earlier pages. */
  first: string | undefined
}

/** What a search read, kept so the next reads only what changed: the text of each element the
 *  transcript holds, with its matches for the last query, until something in it changes; and
 *  how often the query appears in the text the list read of each message it doesn't draw. */
interface SearchMemory {
  units: WeakMap<Element, { text: CollectedText; query?: string; ranges?: Range[] }>
  counts: { query: string; of: WeakMap<Message, { text: string; count: number }> }
}

function createSearchMemory(): SearchMemory {
  return { units: new WeakMap(), counts: { query: '', of: new WeakMap() } }
}

/** The matches of the query in one element the transcript holds, read again only once it changed. */
function unitRanges(memory: SearchMemory, unit: Element, query: string): Range[] {
  let read = memory.units.get(unit)
  if (!read) {
    read = { text: collectText(unit) }
    memory.units.set(unit, read)
  }
  if (read.query !== query || !read.ranges) {
    read.query = query
    read.ranges = rangesIn(read.text, query, MAX_MATCHES)
  }
  return read.ranges
}

function indexCount(memory: SearchMemory, message: Message, text: string, query: string): number {
  if (memory.counts.query !== query) {
    memory.counts = { query, of: new WeakMap() }
  }
  const known = memory.counts.of.get(message)
  if (known?.text === text) {
    return known.count
  }
  const count = countMatches(text, query, MAX_MATCHES)
  memory.counts.of.set(message, { text, count })
  return count
}

/** The element of those the transcript holds that node is in. */
function unitOf(node: Node, transcript: Element): Node {
  let at = node
  while (at.parentNode && at.parentNode !== transcript) {
    at = at.parentNode
  }
  return at
}

// Painted with the CSS Custom Highlight API, so the transcript's DOM, which
// React owns, is never touched. A browser without it still counts and scrolls.
function paint({ hits, current }: Pick<Found, 'hits' | 'current'>) {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) {
    return
  }
  const shown = hits[current]?.range
  const others = hits.flatMap((hit) => (hit.range && hit.range !== shown ? [hit.range] : []))
  if (others.length > 0) {
    CSS.highlights.set(MATCHES, new Highlight(...others))
  } else {
    CSS.highlights.delete(MATCHES)
  }
  if (!shown) {
    CSS.highlights.delete(CURRENT)
    return
  }
  const highlight = new Highlight(shown)
  highlight.priority = 1
  CSS.highlights.set(CURRENT, highlight)
}

/** Every match of the query, in reading order: in the messages above those
 *  drawn, in those drawn, and in those below, up to MAX_MATCHES. Each row is
 *  read in one pass, and only once until it changes. */
function search(
  transcript: Element | null,
  query: string,
  source: FindSource | undefined,
  memory: SearchMemory,
): Omit<Found, 'current'> {
  if (!findPattern(query)) {
    return { hits: [], more: false, unread: false }
  }
  const counted = new Map<string | null, number>()
  const drawn: Hit[] = []
  const rows = new Set<string>()
  for (const unit of transcript?.children ?? []) {
    const id = unit instanceof HTMLElement ? (unit.dataset['row'] ?? null) : null
    if (id !== null) {
      rows.add(id)
    }
    if (drawn.length === MAX_MATCHES) {
      continue
    }
    for (const range of unitRanges(memory, unit, query)) {
      if (drawn.length === MAX_MATCHES) {
        break
      }
      const k = counted.get(id) ?? 0
      counted.set(id, k + 1)
      drawn.push({ id, k, range, where: 'drawn' })
    }
  }
  let more = drawn.length === MAX_MATCHES
  let unread = false
  if (!source) {
    return { hits: drawn, more, unread }
  }
  const { messages, index } = source
  const first = messages.findIndex((m) => rows.has(m.id))
  const last = messages.findLastIndex((m) => rows.has(m.id))
  const read = (from: number, to: number, where: Hit['where']) => {
    const hits: Hit[] = []
    for (const message of messages.slice(from, to)) {
      if (message.pseudo) {
        continue
      }
      const text = index.get(message)
      if (text === undefined) {
        more = true
        unread = true
        continue
      }
      const count = indexCount(memory, message, text, query)
      for (let k = 0; k < count; k++) {
        hits.push({ id: message.id, k, range: null, where })
      }
    }
    return hits
  }
  const hits =
    first === -1
      ? read(0, messages.length, 'after')
      : [...read(0, first, 'before'), ...drawn, ...read(last + 1, messages.length, 'after')]
  if (hits.length > MAX_MATCHES) {
    more = true
  }
  return { hits: hits.slice(0, MAX_MATCHES), more, unread }
}

/** The first match from the top of what the reader is looking at, as a
 *  browser's find starts from where the page is scrolled to. */
function fromView(hits: Hit[], transcript: Element | null): number {
  const top = transcript?.closest('[role="log"]')?.getBoundingClientRect().top
  const index = hits.findIndex(
    (hit) =>
      hit.where === 'after' ||
      (hit.where === 'drawn' &&
        (top === undefined ||
          !hit.range ||
          typeof hit.range.getBoundingClientRect !== 'function' ||
          hit.range.getBoundingClientRect().top >= top)),
  )
  return index === -1 ? Math.max(hits.length - 1, 0) : index
}

/** Where hit is among hits found again, or for a message that matches fewer
 *  times now, its last match there. */
function sameHit(hits: Hit[], hit: Hit | undefined): number {
  if (!hit) {
    return -1
  }
  const at = hits.findIndex((h) => h.id === hit.id && h.k === hit.k)
  return at !== -1 || hit.id === null ? at : hits.findLastIndex((h) => h.id === hit.id)
}

/** Find in the transcript under root: ⌘F or FIND_IN_TRANSCRIPT_EVENT opens it,
 *  and it finds again as the transcript streams. With a source, it also finds
 *  in the messages the list doesn't draw, and draws one to show a match in it. */
export function useTranscriptFind(
  root: RefObject<HTMLElement | null>,
  enabled: boolean,
  source?: FindSource,
) {
  const [open, setOpen] = useState(false)
  const [query, setTyped] = useState('')
  // The query the matches are for: one typed a key at a time waits for the reader to pause.
  const [searched, setSearched] = useState<string | null>(null)
  const [found, setFound] = useState<Found>(NONE)
  const [focusTick, setFocusTick] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const foundRef = useRef(found)
  const queryRef = useRef(query)
  const searchedRef = useRef<string | null>(null)
  const sourceRef = useRef(source)
  useLayoutEffect(() => {
    sourceRef.current = source
  })
  // The query arrived whole, as a paste does, rather than a key at a time: it is searched at once.
  const wholeRef = useRef(true)
  // The reader paused on the query, or stepped through its matches: find goes to a match it shows.
  const settledRef = useRef(false)
  const [memory] = useState(createSearchMemory)
  // Each landing on a match; one that finishes after a newer one began does nothing.
  const landing = useRef(0)
  const earlierRef = useRef<Earlier | null>(null)
  const [earlierState, setEarlierState] = useState<Earlier['state'] | null>(null)
  // The earliest match the reader stepped back from, while the host loads those before it.
  const backRef = useRef<Hit | null>(null)
  // Finds again, as the transcript changing does, while find is open on a query.
  const againRef = useRef<((wait?: number) => void) | null>(null)

  const show = useCallback(() => {
    if (!inputRef.current) {
      const active = document.activeElement
      returnFocus.current = active instanceof HTMLElement ? active : null
    }
    setOpen(true)
    setFocusTick((n) => n + 1)
  }, [])

  const setQuery = useCallback((next: string) => {
    wholeRef.current = next.length > queryRef.current.length + 1
    queryRef.current = next
    setTyped(next)
  }, [])

  const settle = useCallback((next: Found) => {
    foundRef.current = next
    setFound(next)
  }, [])

  // Counts the query's matches and picks the first from the view, without going to it.
  const find = useCallback(
    (q: string) => {
      const transcript = transcriptOf(root.current)
      const base = search(transcript, q, sourceRef.current, memory)
      searchedRef.current = q
      setSearched(q)
      settle({ ...base, current: fromView(base.hits, transcript) })
    },
    [root, memory, settle],
  )

  // Shows the match at target: one in a message the list doesn't draw is drawn first.
  const land = useCallback(
    async (base: Omit<Found, 'current'>, target: number) => {
      const ticket = ++landing.current
      const hit = base.hits[target]
      settle({ ...base, current: target })
      if (hit && !hit.range && hit.id !== null && sourceRef.current) {
        await sourceRef.current.reveal(hit.id)
        if (ticket !== landing.current) {
          return
        }
        const again = search(
          transcriptOf(root.current),
          searchedRef.current ?? '',
          sourceRef.current,
          memory,
        )
        const at = sameHit(again.hits, hit)
        settle({
          ...again,
          current: at === -1 ? Math.min(target, Math.max(again.hits.length - 1, 0)) : at,
        })
      }
      const range = foundRef.current.hits[foundRef.current.current]?.range
      if (range) {
        revealRange(range)
      }
    },
    [root, memory, settle],
  )

  // Asks the host for the earlier history that matches the query, unless it is already asking.
  const askEarlier = useCallback(() => {
    const ask = sourceRef.current?.earlier
    const query = queryRef.current
    const asked = earlierRef.current
    if (!ask || !findPattern(query) || (asked?.query === query && asked.state === 'asking')) {
      return
    }
    asked?.controller.abort()
    const entry: Earlier = {
      query,
      state: 'asking',
      controller: new AbortController(),
      first: sourceRef.current?.messages[0]?.id,
    }
    earlierRef.current = entry
    setEarlierState('asking')
    const settled = (state: Earlier['state']) => {
      if (earlierRef.current !== entry) {
        return
      }
      entry.state = state
      setEarlierState(state)
      againRef.current?.()
    }
    ask(query, entry.controller.signal).then(
      (more) => settled(more ? 'more' : 'none'),
      // A host that failed to load may still hold more.
      () => settled('more'),
    )
  }, [])

  const step = useCallback(
    (by: 1 | -1) => {
      // Before the pause, a step finds what the pause would have, and steps from there.
      if (searchedRef.current !== queryRef.current) {
        find(queryRef.current)
      }
      settledRef.current = true
      const { hits, current } = foundRef.current
      const earlier = earlierRef.current
      // A step back still under way, the host's answer in, takes the press: the step lands on the
      // match what it loaded holds, once that is read, rather than this press wrapping round past
      // it to the end.
      if (by === -1 && current === 0 && backRef.current && earlier?.state !== 'asking') {
        againRef.current?.()
        return
      }
      // Back past the earliest match, or back from none, while earlier history may hold more: the
      // host loads the next, and find lands on it, rather than wrapping round to the end.
      if (by === -1 && current === 0 && sourceRef.current?.earlier && earlier?.state !== 'none') {
        backRef.current = hits[0] ?? null
        askEarlier()
        return
      }
      if (hits.length > 0) {
        backRef.current = null
        void land(foundRef.current, (current + by + hits.length) % hits.length)
      }
    },
    [find, land, askEarlier],
  )
  useEffect(() => {
    if (!enabled) {
      return
    }
    const findKey = (e: KeyboardEvent) =>
      (isMac() ? e.metaKey : e.ctrlKey) && !e.altKey && ['f', 'g'].includes(e.key.toLowerCase())
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase()
      // ⇧⌘F is the conversation shortcuts' search, and a dialog keeps its own keys.
      if (
        key === 'f' &&
        !e.shiftKey &&
        !e.defaultPrevented &&
        !document.querySelector('[aria-modal="true"]')
      ) {
        e.preventDefault()
        show()
      } else if (key === 'g' && inputRef.current) {
        e.preventDefault()
        step(e.shiftKey ? -1 : 1)
      }
    }
    const onFind = () => {
      if (onScreen(root.current)) {
        show()
      }
    }
    const stopKeys = listenWhileShown(document, () => root.current, findKey, onKeyDown)
    document.addEventListener(FIND_IN_TRANSCRIPT_EVENT, onFind)
    return () => {
      stopKeys()
      document.removeEventListener(FIND_IN_TRANSCRIPT_EVENT, onFind)
    }
  }, [enabled, show, step, root])

  useEffect(() => {
    if (open && focusTick > 0) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [open, focusTick])

  // What a search read of an element the transcript holds stands until something in it changes,
  // shows or hides; the transcript changing finds again.
  useEffect(() => {
    const target = root.current
    if (!open || !target) {
      return
    }
    memory.units = new WeakMap()
    const observer = new MutationObserver((records) => {
      const transcript = transcriptOf(target)
      let changed = !transcript
      for (const r of records) {
        if (!transcript || r.target === transcript) {
          changed = true
        } else if (transcript.contains(r.target)) {
          memory.units.delete(unitOf(r.target, transcript) as Element)
          changed ||= r.type !== 'attributes'
        } else if (r.type !== 'attributes' && r.target.contains(transcript)) {
          // A remount above the messages.
          changed = true
        }
        // The bar's own count, the composer and the rows the list reads change too, but not what matches.
      }
      if (changed) {
        againRef.current?.(200)
      }
    })
    observer.observe(target, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'open'],
    })
    // A width can show or hide what a breakpoint does.
    const forget = () => {
      memory.units = new WeakMap()
    }
    window.addEventListener('resize', forget)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', forget)
    }
  }, [open, root, memory])

  // A query that arrives whole is counted at once; one typed a key at a time, once the reader
  // pauses. At the pause find goes to the match and asks the host about earlier history.
  const asksEarlier = !!source?.earlier
  useEffect(() => {
    landing.current++
    settledRef.current = false
    if (!open) {
      searchedRef.current = null
      setSearched(null)
      settle(NONE)
      return
    }
    const whole = wholeRef.current
    // Find opening again on the query it kept searches at once.
    wholeRef.current = true
    if (whole || !findPattern(query)) {
      find(query)
    } else {
      searchedRef.current = null
      setSearched(null)
      settle(NONE)
    }
    if (!findPattern(query)) {
      return
    }
    const timer = setTimeout(() => {
      if (searchedRef.current !== query) {
        find(query)
      }
      if (!settledRef.current) {
        settledRef.current = true
        void land(foundRef.current, foundRef.current.current)
      }
      // A step back may have asked already.
      if (asksEarlier && earlierRef.current?.query !== query) {
        askEarlier()
      }
    }, PAUSE_MS)
    return () => {
      clearTimeout(timer)
      earlierRef.current?.controller.abort()
      earlierRef.current = null
      backRef.current = null
      setEarlierState(null)
    }
  }, [open, query, asksEarlier, askEarlier, find, land, settle])

  // Streaming adds text, a remount replaces it, and the list reads the messages
  // it doesn't draw. Find again, keeping the reader's place rather than
  // scrolling them away from what they are reading.
  const index = source?.index
  useEffect(() => {
    const target = root.current
    const q = searched
    if (!open || q === null || !findPattern(q) || !target) {
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let due = Number.POSITIVE_INFINITY
    // What the list reads and what the host answers is searched as soon as the task that brought
    // it ends, since a host loading page after page waits on it; a reply streaming in at most
    // every 200 ms.
    const again = (wait = 0) => {
      const at = performance.now() + wait
      if (timer && due <= at) {
        return
      }
      clearTimeout(timer)
      due = at
      timer = setTimeout(() => {
        timer = undefined
        due = Number.POSITIVE_INFINITY
        run()
      }, wait)
    }
    const run = () => {
      const prev = foundRef.current
      const transcript = transcriptOf(target)
      const next = search(transcript, q, sourceRef.current, memory)
      const back = backRef.current
      const asked = earlierRef.current
      // The host's server can match text the view doesn't show, such as a call's folded
      // output, so what it loaded may hold no match. Once all of it is read, find asks for
      // the next earlier one, until one shows or the host says none is left. Only after an
      // answer that loaded earlier pages: one that failed or loaded nothing waits for Previous.
      const askAgain =
        !next.unread &&
        asked?.query === q &&
        asked.state === 'more' &&
        asked.first !== sourceRef.current?.messages[0]?.id
      if (back) {
        const at = sameHit(next.hits, back)
        // The match before the one the reader stepped back from has arrived.
        if (at > 0) {
          backRef.current = null
          void land(next, at - 1)
          return
        }
        if (askAgain) {
          settle({ ...next, current: Math.max(at, 0) })
          askEarlier()
          return
        }
        // The host has answered and every message is read, and none arrived: with no more
        // earlier history to hold one, step back as find does, round to the end.
        if (asked?.state !== 'asking' && !next.unread) {
          backRef.current = null
          if (asked?.state === 'none' && next.hits.length > 0) {
            void land(next, next.hits.length - 1)
            return
          }
        }
      }
      // The first matches found while the list reads are shown as find shows any: gone to
      // once the reader has paused on the query.
      if (prev.hits.length === 0 && next.hits.length > 0) {
        const first = fromView(next.hits, transcript)
        if (settledRef.current) {
          void land(next, first)
        } else {
          settle({ ...next, current: first })
        }
        return
      }
      const at = sameHit(next.hits, prev.hits[prev.current])
      settle({
        ...next,
        current: at === -1 ? Math.min(prev.current, Math.max(next.hits.length - 1, 0)) : at,
      })
      if (next.hits.length === 0 && askAgain) {
        askEarlier()
      }
    }
    againRef.current = again
    const stop = index?.subscribe(() => again())
    return () => {
      againRef.current = null
      stop?.()
      clearTimeout(timer)
    }
  }, [open, searched, root, index, memory, land, settle, askEarlier])

  // The highlights are the page's, not this view's: only clear what this view painted,
  // so another view mounting or unmounting leaves an open find's matches alone.
  const painted = useRef(false)
  useEffect(() => {
    const ranged = found.hits.some((hit) => hit.range)
    if (ranged || painted.current) {
      paint(found)
      painted.current = ranged
    }
  }, [found])
  useEffect(
    () => () => {
      if (painted.current) {
        paint(NONE)
      }
    },
    [],
  )

  const earlierMayMatch = asksEarlier && !!findPattern(query) && earlierState !== 'none'

  const close = useCallback(() => {
    setOpen(false)
    const target = returnFocus.current
    returnFocus.current = null
    if (target?.isConnected) {
      target.focus()
    }
  }, [])
  const next = useCallback(() => step(1), [step])
  const previous = useCallback(() => step(-1), [step])

  return {
    open: enabled && open,
    query,
    setQuery,
    // Typed a key at a time, the query waits for the reader to pause before find counts it.
    pending: open && !!findPattern(query) && searched !== query,
    total: found.hits.length,
    current: found.current,
    // Earlier history may match too until the host says it holds none.
    more: found.more || earlierMayMatch,
    // Previous asks the host for an earlier match, with none found yet as well.
    backward: found.hits.length > 0 || earlierMayMatch,
    next,
    previous,
    close,
    inputRef,
  }
}

export type TranscriptFind = ReturnType<typeof useTranscriptFind>

/** The find bar over the transcript, in line with its column. */
export function TranscriptFindBar({ find }: { find: TranscriptFind }) {
  const { strings } = useChatConfig()
  const t = strings.find
  if (!find.open) {
    return null
  }
  const { total, current, more } = find
  // While the list still reads the messages it doesn't draw, the count says more may come; while
  // the reader types, it says nothing until they pause.
  const count =
    !find.query.trim() || find.pending
      ? ''
      : total === 0
        ? more
          ? ''
          : t.none
        : (more ? t.countCapped : t.count)(current + 1, total)

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      // Closes the bar, and only the bar: a running turn keeps going.
      e.preventDefault()
      find.close()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (e.shiftKey) {
        find.previous()
      } else {
        find.next()
      }
    }
  }

  return (
    <search
      aria-label={t.label}
      data-testid="transcript-find"
      className="block border-b theme-border bg-(--theme-panel-bg)"
    >
      <div className="mx-auto flex w-full max-w-[var(--chat-column,50rem)] items-center gap-1 px-4 py-2">
        <label
          className={cx(
            fieldBox({ size: 'sm', within: true, padded: false }),
            'flex flex-1 cursor-text items-center gap-2 px-2',
          )}
        >
          <SearchIcon aria-hidden="true" className="size-3 shrink-0 theme-muted-text" />
          <input
            ref={find.inputRef}
            type="text"
            value={find.query}
            onChange={(e) => find.setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            aria-label={t.label}
            placeholder={t.label}
            autoComplete="off"
            spellCheck={false}
            className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-(--theme-placeholder)"
          />
          <span
            role="status"
            data-testid="transcript-find-count"
            className="shrink-0 tabular-nums theme-muted-text"
          >
            {count}
          </span>
        </label>
        <IconButton
          icon={<ChevronUpIcon />}
          label={t.previous}
          variant="ghost"
          size="sm"
          disabled={!find.backward}
          onClick={find.previous}
        />
        <IconButton
          icon={<ChevronDownIcon />}
          label={t.next}
          variant="ghost"
          size="sm"
          disabled={total === 0}
          onClick={find.next}
        />
        <IconButton
          icon={<CloseIcon />}
          label={t.close}
          variant="ghost"
          size="sm"
          onClick={find.close}
        />
      </div>
    </search>
  )
}
