import type { ReactNode } from 'react'
import {
  codePointLabel,
  HIDDEN_MARK,
  type HiddenKind,
  type HiddenPart,
  type ShownOptions,
  shownParts,
} from '../../agent/toolfmt'
import { useChatConfig } from '../../core/config'
import type { ChatStrings } from '../../strings'

type TranscriptStrings = ChatStrings['agentTranscript']

// Tinted without padding, so a mark in a monospace line keeps the columns after it in place.
const markClasses = 'rounded-sm bg-(--theme-warning-muted) text-(--theme-warning-text)'

// A run of marks is one tinted span, hidden from screen readers, which hear one name for the run. The
// name sits beside it in a box of its own, as sr-only's absolute position makes it anyway, so an
// accessible name sets it apart from the text on either side; a copy leaves it out and takes the marks.
function Marks({ count, name }: { count: number; name: string }) {
  return (
    <>
      <span aria-hidden="true" title={name} className={markClasses}>
        {HIDDEN_MARK.repeat(count)}
      </span>
      <span className="sr-only select-none" style={{ display: 'inline-block' }}>
        {name}
      </span>
    </>
  )
}

// A run is named by the most telling kind in it, so a direction control among invisible characters is
// still heard, and by the distinct code points it holds, the first few of them.
const KIND_WEIGHT: Record<HiddenKind, number> = { direction: 3, control: 2, space: 1, invisible: 0 }

function runName(run: HiddenPart[], t: TranscriptStrings): string {
  const kind = run.reduce<HiddenKind>(
    (worst, part) => (KIND_WEIGHT[part.kind] > KIND_WEIGHT[worst] ? part.kind : worst),
    'invisible',
  )
  // The most telling come first, so a direction control is listed even in a long run.
  const ordered = [...run].sort((a, b) => KIND_WEIGHT[b.kind] - KIND_WEIGHT[a.kind])
  const codes = [...new Set(ordered.map((part) => codePointLabel(part.codePoint)))]
  return t.hiddenRun(run.length, kind, codes.slice(0, 4), codes.length > 4)
}

function nameOf(part: HiddenPart, t: TranscriptStrings): string {
  const code = codePointLabel(part.codePoint)
  return part.kind === 'direction'
    ? t.hiddenDirection(code)
    : part.kind === 'control'
      ? t.hiddenControl(code)
      : part.kind === 'space'
        ? t.hiddenSpace(code)
        : t.hiddenInvisible(code)
}

// A right-to-left word: its letters, with the joiners and marks inside it.
const RTL =
  '\\u0590-\\u08ff\\ufb1d-\\ufdff\\ufe70-\\ufefc\\u{10800}-\\u{10fff}\\u{1e800}-\\u{1efff}'
// A joiner at a word's edge goes inside it too, where it still shapes the letter beside it.
const RIGHT_TO_LEFT = new RegExp(
  `[\\u200c\\u200d]?[${RTL}](?:[${RTL}\\p{M}\\u200c\\u200d]*[${RTL}])?[\\p{M}\\u200c\\u200d]*`,
  'gu',
)

// Under a forced run order a right-to-left word would draw backwards, so each word is isolated to read
// as written. Words stay in the order they run, as arguments do: a phrase of several words reads in that
// order rather than right to left, so no argument seems to swap places with another.
function isolated(text: string, key: number): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(RIGHT_TO_LEFT)) {
    if (match.index > last) {
      out.push(text.slice(last, match.index))
    }
    out.push(
      <bdi key={key + match.index} dir="rtl">
        {match[0]}
      </bdi>,
    )
    last = match.index + match[0].length
  }
  if (last < text.length) {
    out.push(text.slice(last))
  }
  return out
}

// Marks already in text, from `sanitizeLabel` or `sanitizePanelText`, tinted and named generically:
// only where a hidden character was is known. A literal mark is tinted too: a false alarm, never a
// hidden character shown as plain text.
function tinted(
  text: string,
  key: number,
  t: TranscriptStrings,
  render: (s: string, k: number) => ReactNode[],
): ReactNode[] {
  const out: ReactNode[] = []
  let offset = 0
  for (const match of text.matchAll(new RegExp(`([^${HIDDEN_MARK}]+)|(${HIDDEN_MARK}+)`, 'gu'))) {
    const [whole, plain] = match
    if (plain !== undefined) {
      out.push(...render(plain, key + offset))
    } else {
      out.push(
        <Marks
          key={key + offset}
          count={whole.length}
          name={whole.length === 1 ? t.hiddenMark : t.hiddenMarks(whole.length)}
        />,
      )
    }
    offset += whole.length
  }
  return out
}

// Text that runs is drawn in the order it runs: a right-to-left letter alone can otherwise move the
// arguments around it, with no hidden character to mark.
export const runOrder = '[unicode-bidi:bidi-override]'

// A mark's name is placed absolutely, by its nearest positioned ancestor. A box that clips or scrolls
// marked text is that ancestor, so the name is clipped and scrolled with its marks instead of
// widening or lengthening the thread around them.
export const holdsMarks = 'relative'

/** Model-controlled text in the order it runs, with each hidden character marked where it is and
 *  named for anyone who points at it or hears it. `runOrder` is for text drawn with its bidi
 *  overridden, so its right-to-left words still read as written. `marked` also tints the marks text
 *  already carries, for text a host may have run through `sanitizeLabel` first. */
export function ShownText({
  text,
  runOrder = false,
  marked = false,
  ...options
}: { text: string; runOrder?: boolean; marked?: boolean } & ShownOptions) {
  const { strings } = useChatConfig()
  const t = strings.agentTranscript
  const plain = (s: string, key: number): ReactNode[] => (runOrder ? isolated(s, key) : [s])
  const out: ReactNode[] = []
  let run: HiddenPart[] = []
  let offset = 0
  const flush = () => {
    const first = run[0]
    if (first) {
      const name = run.length === 1 ? nameOf(first, t) : runName(run, t)
      out.push(<Marks key={offset} count={run.length} name={name} />)
      offset += run.length
      run = []
    }
  }
  for (const part of shownParts(text, options)) {
    if (typeof part === 'string') {
      flush()
      out.push(...(marked ? tinted(part, offset, t, plain) : plain(part, offset)))
      offset += part.length
    } else {
      run.push(part)
    }
  }
  flush()
  return <>{out}</>
}

/** Text already made safe by `sanitizeLabel` or `sanitizePanelText`, with its marks tinted and named. */
export function MarkedText({ text }: { text: string }) {
  const { strings } = useChatConfig()
  if (!text.includes(HIDDEN_MARK)) {
    return <>{text}</>
  }
  return <>{tinted(text, 0, strings.agentTranscript, (s) => [s])}</>
}
