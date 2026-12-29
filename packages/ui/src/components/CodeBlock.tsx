import {
  type CSSProperties,
  memo,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react'
import { cx } from '../cx'
import { DownloadIcon } from '../icons'
import { CodeLine } from './CodeLine'
import { CopyButton } from './CopyButton'
import type { CodeToken } from './codeHighlight'
import { IconButton } from './IconButton'
import { useStrings } from './Provider'

export interface CodeBlockProps {
  /** The code, as it is copied and downloaded. */
  code: string
  /** The language to highlight it as, such as `yaml`; the header names it
   *  unless `title` says otherwise. Without it the code reads as plain text. */
  language?: string | undefined
  /** The header's text in place of the language, such as a file's name. */
  title?: ReactNode
  /** Names the code for assistive technology where `title` is not plain text;
   *  by default the title, or the language ("yaml code"). */
  label?: string | undefined
  /** Adds a download button that saves the code under this name. */
  filename?: string | undefined
  /** Controls of the host's own, before download and copy. */
  headerActions?: ReactNode
  /** The copy button; on by default. */
  copy?: boolean | undefined
  /** Numbers the lines; on by default when there is more than one. */
  lineNumbers?: boolean | undefined
  /** The first line's number, for an excerpt. */
  startLine?: number | undefined
  /** Breaks long lines instead of scrolling them sideways. */
  wrap?: boolean | undefined
  /** Grows to the height of its container and scrolls inside it, for a view
   *  that is the code, such as a tab. Without it the block is as tall as its
   *  code, up to `maxHeight`. */
  fill?: boolean | undefined
  /** The tallest it grows before it scrolls, as a CSS length or in pixels. */
  maxHeight?: number | string | undefined
  /** The code is still arriving: each chunk is colored as it is drawn, and the
   *  block keeps its end in view while it is scrolled there. */
  streaming?: boolean | undefined
  /** On a phone, reaches past the host's content padding (`p-4`) to the
   *  container's edges, without corners, so long lines get the screen's width. */
  bleed?: boolean | undefined
  className?: string | undefined
}

// A line is drawn again only when its text or tokens change, so a block that
// streams in redraws the line still arriving, not every line above it.
const Line = memo(CodeLine)

type Highlighting = typeof import('./codeHighlight')

// The highlighter loads with the first block that renders, never with the page. Once it has, a
// block colors its code as it draws it.
let highlighting: Highlighting | undefined
let loadingHighlighting: Promise<Highlighting> | undefined

function loadHighlighting(): Promise<Highlighting> {
  loadingHighlighting ??= import('./codeHighlight').then((module) => {
    highlighting = module
    return module
  })
  return loadingHighlighting
}

interface Waiting {
  box: RefObject<HTMLElement | null>
  source: string
  language: string
  color: () => void
  /** The tokenizer reading the block and how much of its code it has read, once begun. */
  read?: { tokenizer: InstanceType<Highlighting['CodeTokenizer']>; at: number }
}

// Whole blocks drawn plain until their colors are worked out, nearest the view first, a slice of
// time at a time. Blocks in view are colored as the commit that draws them ends, for a slice, and
// what that leaves follows in turns of their own, so neither a page of code nor the first block in
// a language, whose grammar compiles as it is first read, holds the page up for longer than that.
const waiting = new Set<Waiting>()
const awaitingGrammar = new Set<string>()
let checkQueued = false
let turnQueued = false

// How long a turn at coloring runs before the page gets the thread back.
const COLOR_SLICE_MS = 4
// Each step reads at least this much more of a block's code, to the end of a line, and at least a
// sixty-fourth of it, so most blocks are read in one step and a long one in a bounded number.
const COLOR_STEP = 1024
const STEPS_PER_BLOCK = 64

/** How far the block is from the viewport, or Infinity for one that isn't shown. */
function distanceFromView(el: Element | null): number {
  const box = el?.getBoundingClientRect()
  if (!box || box.height === 0) {
    return Number.POSITIVE_INFINITY
  }
  if (box.right <= 0 || box.left >= innerWidth) {
    return Number.POSITIVE_INFINITY
  }
  return box.top >= innerHeight ? box.top - innerHeight : box.bottom <= 0 ? -box.bottom : 0
}

/** Loads the grammars waiting blocks need. One that loads colors nothing in the turn that made it. */
function loadGrammars(h: Highlighting) {
  for (const entry of waiting) {
    if (!h.isReady(entry.language) && !awaitingGrammar.has(entry.language)) {
      awaitingGrammar.add(entry.language)
      const loaded = () => {
        awaitingGrammar.delete(entry.language)
        colorLater()
      }
      h.load(entry.language).then(loaded, () => awaitingGrammar.delete(entry.language))
    }
  }
}

/** Loads the grammars waiting blocks need, and colors the blocks in view whose grammar is ready
 *  for a slice. */
function colorInView(h: Highlighting) {
  loadGrammars(h)
  colorSome(h, true)
}

/** Once for every block a commit draws, after them all. */
function afterCommit() {
  checkQueued = false
  if (highlighting) {
    colorInView(highlighting)
  } else {
    loadHighlighting().then(colorInView, () => {})
  }
}

type PostTask = (callback: () => void) => Promise<unknown>

// A task of its own, which a run of them is never held back between as nested timeouts are, each
// at least 4ms after the one before once they nest five deep.
function nextTurn(callback: () => void) {
  const scheduler = (globalThis as { scheduler?: { postTask?: PostTask } }).scheduler
  if (scheduler?.postTask) {
    scheduler.postTask(callback)
    return
  }
  const { port1, port2 } = new MessageChannel()
  port1.onmessage = () => {
    port1.close()
    callback()
  }
  port2.postMessage(null)
}

function colorLater() {
  if (!turnQueued && waiting.size > 0) {
    turnQueued = true
    nextTurn(() => {
      turnQueued = false
      if (highlighting) {
        colorSome(highlighting, false)
      }
    })
  }
}

/** Reads the next lines of a block until the slice is up; true once the block is colored. The
 *  grammar carries on from one step to the next, so the block reads as it does read whole. */
function colorLines(h: Highlighting, entry: Waiting, start: number): boolean {
  // Another block of the same code may have been colored since this one began.
  if (h.cachedHighlight(entry.source, entry.language)) {
    waiting.delete(entry)
    entry.color()
    return true
  }
  entry.read ??= { tokenizer: new h.CodeTokenizer(), at: 0 }
  const read = entry.read
  // Code with no grammar has no state to carry from one step to the next, so it is read whole.
  const step = h.hasGrammar(entry.language)
    ? Math.max(COLOR_STEP, Math.ceil(entry.source.length / STEPS_PER_BLOCK))
    : Number.POSITIVE_INFINITY
  do {
    const end = entry.source.indexOf('\n', read.at + step - 1)
    if (end < 0) {
      h.highlight(entry.source, entry.language, read.tokenizer)
      waiting.delete(entry)
      entry.color()
      return true
    }
    read.at = end + 1
    read.tokenizer.tokenize(entry.source.slice(0, read.at), entry.language)
  } while (performance.now() - start < COLOR_SLICE_MS)
  return false
}

/** Colors the waiting blocks whose grammar is ready, nearest the view first, or those in view
 *  alone, for a slice of time, and leaves the rest to later turns. */
function colorSome(h: Highlighting, inViewOnly: boolean) {
  const nearest = [...waiting]
    .filter((entry) => h.isReady(entry.language))
    .map((entry) => ({ entry, distance: distanceFromView(entry.box.current) }))
    .filter(({ distance }) => !inViewOnly || distance === 0)
    .sort((a, b) => a.distance - b.distance)
  // After measuring, which may lay the page out: a slice spent on that would color nothing.
  const start = performance.now()
  for (const { entry } of nearest) {
    if (performance.now() - start >= COLOR_SLICE_MS) {
      break
    }
    colorLines(h, entry, start)
  }
  if ([...waiting].some((entry) => h.isReady(entry.language))) {
    colorLater()
  }
}

function waitForColor(entry: Waiting): () => void {
  waiting.add(entry)
  if (!checkQueued) {
    checkQueued = true
    queueMicrotask(afterCommit)
  }
  return () => {
    waiting.delete(entry)
  }
}

// Each line's tokens, or null while the block shows its code plain. Code that streams in, and a
// block colored once already, is colored in the same commit that draws it; a whole block waits
// its turn the first time.
function useHighlighted(
  source: string,
  language: string,
  streaming: boolean,
  box: RefObject<HTMLElement | null>,
): CodeToken[][] | null {
  const [colored, setColored] = useState(false)
  const [, wake] = useReducer((n: number) => n + 1, 0)
  const tokenizer = useRef<InstanceType<Highlighting['CodeTokenizer']> | null>(null)
  const h = highlighting
  const ready = !!h?.isReady(language)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `ready` is when `h` can tokenize `language`
  const rows = useMemo(() => {
    if (!h || !ready) {
      return null
    }
    tokenizer.current ??= new h.CodeTokenizer()
    const own = tokenizer.current
    if (streaming) {
      return own.tokenize(source, language)
    }
    return (
      h.cachedHighlight(source, language) ??
      (colored || own.started ? h.highlight(source, language, own) : null)
    )
  }, [h, ready, source, language, streaming, colored])
  const plain = rows === null
  useEffect(() => {
    if (!plain) {
      return
    }
    if (!streaming && !colored) {
      return waitForColor({ box, source, language, color: () => setColored(true) })
    }
    loadHighlighting()
      .then((module) => module.load(language))
      .then(wake)
      .catch(() => {})
    return undefined
  }, [plain, streaming, colored, box, source, language])
  return rows
}

function isScrollable(el: HTMLElement) {
  return el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1
}

function downloadText(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  // After the click has handed the URL to the download.
  setTimeout(() => URL.revokeObjectURL(url))
}

/** Code to read on a page, such as a workflow's YAML: highlighted in the
 *  theme's code colors, with numbered lines, a copy button and, given a
 *  `filename`, a download button. Markdown's fenced code renders as one, so
 *  both read the same. */
export function CodeBlock({
  code,
  language = '',
  title,
  label,
  filename,
  headerActions,
  copy = true,
  lineNumbers,
  startLine = 1,
  wrap = false,
  fill = false,
  maxHeight,
  streaming = false,
  bleed = false,
  className,
}: CodeBlockProps) {
  const { common: t } = useStrings()
  // A final newline ends the last line rather than starting an empty one.
  const source = code.endsWith('\n') ? code.slice(0, -1) : code
  const lines = useMemo(() => source.split('\n'), [source])
  const body = useRef<HTMLDivElement>(null)
  const highlighted = useHighlighted(source, language, streaming, body)
  const tokens = highlighted?.length === lines.length ? highlighted : null
  const numbered = lineNumbers ?? lines.length > 1
  const lastLine = startLine + lines.length - 1

  // While code streams in, the end stays in view unless the reader has scrolled up to read. The
  // chunk that ends the code usually brings its last lines too, so that one is followed as well.
  const follow = useRef(streaming)
  const wasStreaming = useRef(streaming)
  useLayoutEffect(() => {
    follow.current = streaming || wasStreaming.current
    if (!streaming && wasStreaming.current) {
      // Past the frame that draws the code's end, whose sizes are observed after its first
      // animation frame callbacks.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          follow.current = false
        }),
      )
    }
    wasStreaming.current = streaming
  }, [streaming])

  const [scrollable, setScrollable] = useState(false)
  // Only a block that scrolls takes focus, so the keys can scroll it; one
  // that shows all of its code is no stop on the way through the page.
  useLayoutEffect(() => {
    const el = body.current
    if (!el) {
      return
    }
    setScrollable(isScrollable(el))
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    // The end is followed when the code's size changes, once the browser has laid it out, so a
    // chunk that adds no line costs no layout. The reader is at the end if they were at the end
    // the block had before it changed, and a block that has just been drawn is read from its end.
    let end = 0
    const observer = new ResizeObserver(() => {
      if (follow.current && el.scrollTop >= end - 4) {
        el.scrollTop = el.scrollHeight
      }
      end = el.scrollHeight - el.clientHeight
      setScrollable(isScrollable(el))
    })
    observer.observe(el)
    if (el.firstElementChild) {
      observer.observe(el.firstElementChild)
    }
    return () => observer.disconnect()
  }, [])

  const name = label ?? (typeof title === 'string' ? title : t.codeOf(language))
  const heading = title ?? language
  const bodyStyle: CSSProperties = {}
  if (!fill && maxHeight !== undefined) {
    bodyStyle.maxHeight = typeof maxHeight === 'number' ? `${maxHeight}px` : maxHeight
  }
  const codeStyle = {
    counterReset: `line ${startLine - 1}`,
    // Wide enough for the longest number, and never narrower than two digits'
    // room, so short blocks keep one gutter.
    '--code-gutter': `max(1.5rem, ${String(lastLine).length}ch)`,
  } as CSSProperties

  return (
    <div
      data-code-block=""
      className={cx(
        // not-prose: an answer's typography styles every pre it holds.
        'not-prose flex flex-col overflow-hidden rounded-xl bg-(--theme-code-bg) text-(--theme-code-text) shadow-[0_0_0_1px_color-mix(in_oklab,var(--theme-app)_8%,transparent)]',
        fill && 'h-full min-h-0',
        bleed && 'max-sm:-mx-4 max-sm:rounded-none',
        className,
      )}
    >
      <div className="flex h-9 shrink-0 items-center gap-2 pr-1.5 pl-4">
        <div
          className={cx(
            'min-w-0 flex-1 truncate',
            // A host's title names the block, as a header does; the language alone is a caption.
            title === undefined
              ? 'text-xs text-(--theme-muted-text-color)'
              : 'text-[13px] font-medium text-(--theme-app)',
          )}
        >
          {heading}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {headerActions}
          {filename && (
            <IconButton
              label={t.download}
              icon={<DownloadIcon />}
              onClick={() => downloadText(code, filename)}
            />
          )}
          {copy && <CopyButton text={code} />}
        </div>
      </div>
      <div
        ref={body}
        dir="ltr"
        className={cx(
          'overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--theme-focus)',
          fill && 'min-h-0 flex-1',
        )}
        style={bodyStyle}
        {...(scrollable ? { tabIndex: 0, role: 'region', 'aria-label': name } : {})}
      >
        <pre
          className={cx(
            'm-0 pt-0.5 pb-3.5 pl-4 font-mono text-sm leading-[1.6]',
            wrap ? 'w-full' : 'w-max min-w-full',
          )}
        >
          <code className="block" style={codeStyle}>
            {lines.map((line, i) => (
              <Line
                // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
                key={i}
                text={line}
                tokens={tokens?.[i] ?? null}
                numbered={numbered}
                wrap={wrap}
              />
            ))}
          </code>
        </pre>
      </div>
    </div>
  )
}
