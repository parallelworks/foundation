// The tool-formatting layer of a terminal coding agent. Pure functions over the recorded (name, args,
// result) triple, so a replayed transcript renders like a live one.

import {
  EMOJI_EMOJI_DEFAULT,
  EMOJI_TEXT_DEFAULT,
  JOIN_CAUSING,
  JOINS_LEFT,
  JOINS_RIGHT,
  TRANSPARENT,
  VIRAMAS,
  ZWJ_PAIRS,
} from './hiddenTables'
import { defaultToolStrings, type ToolStrings } from './toolStrings'

export interface ToolHeader {
  label: string
  arg?: string
  /** A collapsed header shows `arg` alone: a monitor names what it watches, and its script opens with the block. */
  argOnly?: boolean
}

// Mirrors the CLI tool registry's headers; unmapped tools (MCP) fall back to
// their wire name.
const TOOL_HEADERS: Record<string, ToolHeader> = {
  Bash: { label: 'Bash', arg: 'command' },
  ReadFile: { label: 'Read', arg: 'path' },
  WriteFile: { label: 'Write', arg: 'path' },
  EditFile: { label: 'Update', arg: 'path' },
  GlobSearch: { label: 'Glob', arg: 'pattern' },
  GrepSearch: { label: 'Grep', arg: 'pattern' },
  WebFetch: { label: 'WebFetch', arg: 'url' },
  Task: { label: 'Task', arg: 'description' },
  Skill: { label: 'Skill', arg: 'name' },
  SendMessage: { label: 'SendMessage', arg: 'message' },
  BashOutput: { label: 'BashOutput', arg: 'bash_id' },
  KillShell: { label: 'KillShell', arg: 'shell_id' },
  Monitor: { label: 'Monitor', arg: 'description', argOnly: true },
  NotebookRead: { label: 'Read notebook', arg: 'notebook_path' },
  NotebookEdit: { label: 'Update notebook', arg: 'notebook_path' },
  NotebookRun: { label: 'Run in kernel', arg: 'code' },
  AskUserQuestion: { label: 'AskUserQuestion', arg: 'question' },
  TodoWrite: { label: 'TodoWrite' },
}

export function toolHeaderFor(name: string): ToolHeader {
  // An unmapped name is a server's, so it is shown as safely as the model's text.
  return TOOL_HEADERS[name] ?? { label: sanitizeLabel(name) }
}

// Rune-aware truncation with an ellipsis.
export function clip(s: string, max: number): string {
  const r = [...s]
  if (r.length <= max) {
    return s
  }
  if (max <= 3) {
    return r.slice(0, max).join('')
  }
  return `${r.slice(0, max - 3).join('')}...`
}

// Characters that show nothing yet change what text around them seems to say: bidi controls, which
// can reorder a command so it reads as another, and invisible characters, which make two different
// strings look the same. Each is shown as a mark in its place, so what a person approves is what runs.
// Unassigned code points Unicode reserves as ignorable are in too, since renderers draw them as nothing.
// The joiners U+200C and U+200D and the variation selectors are kept only where they join or select.
const HIDDEN: readonly (readonly [number, number])[] = [
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180e, 0x180e],
  [0x200b, 0x200b],
  [0x200e, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0x3164, 0x3164],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfffc],
  [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe0fff],
]

// A person is told these reorder the text around them, which a plain invisible character doesn't.
const DIRECTION: readonly (readonly [number, number])[] = [
  [0x061c, 0x061c],
  [0x200e, 0x200f],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
]

// Spaces a shell doesn't split arguments on, drawn like a space or as nothing, so in text a person
// approves an argument could end where it seems not to.
const LOOKALIKE_SPACES: readonly (readonly [number, number])[] = [
  [0x00a0, 0x00a0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x2800, 0x2800],
  [0x3000, 0x3000],
]

// A variation selector picks how the character before it is drawn, so it shows only after a character
// that has variants of its kind. Anywhere else it draws nothing and can carry a hidden payload, one
// selector after each letter, so it is marked.
const EMOJI_SELECTORS: readonly (readonly [number, number])[] = [[0xfe0e, 0xfe0f]]
const STANDARD_SELECTORS: readonly (readonly [number, number])[] = [[0xfe00, 0xfe0d]]
const IDEOGRAPHIC_SELECTORS: readonly (readonly [number, number])[] = [[0xe0100, 0xe01ef]]
const MONGOLIAN_SELECTORS: readonly (readonly [number, number])[] = [
  [0x180b, 0x180d],
  [0x180f, 0x180f],
]
const SELECTORS: readonly (readonly [number, number])[] = [
  ...EMOJI_SELECTORS,
  ...STANDARD_SELECTORS,
  ...IDEOGRAPHIC_SELECTORS,
  ...MONGOLIAN_SELECTORS,
]

// In a row, emoji take a selector after keycap bases, the copyright and registered signs, and the
// symbol and pictograph blocks; text letters, spaces and joiners don't, so one there could only hide data.
const EMOJI_BASES: readonly (readonly [number, number])[] = [
  [0x23, 0x23],
  [0x2a, 0x2a],
  [0x30, 0x39],
  [0xa9, 0xa9],
  [0xae, 0xae],
  [0x203c, 0x203c],
  [0x2049, 0x2049],
  [0x2122, 0x2122],
  [0x2139, 0x2139],
  [0x2194, 0x21ff],
  [0x2300, 0x23ff],
  [0x24c2, 0x24c2],
  [0x25a0, 0x27bf],
  [0x2934, 0x2935],
  [0x2b00, 0x2bff],
  [0x3030, 0x3030],
  [0x303d, 0x303d],
  [0x3297, 0x3299],
  [0x1f000, 0x1faff],
]

const KEYCAP_BASES: readonly (readonly [number, number])[] = [
  [0x23, 0x23],
  [0x2a, 0x2a],
  [0x30, 0x39],
]

const IDEOGRAPHS: readonly (readonly [number, number])[] = [
  [0x3005, 0x3007],
  [0x3021, 0x3029],
  [0x3038, 0x303b],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xf900, 0xfaff],
  [0x20000, 0x3347f],
]

// The blocks Unicode's standardized variation sequences start in, so a row of ordinary text with one of
// those variants isn't marked: digits, quotation marks, letterlike and math symbols, CJK punctuation,
// strokes and ideographs, Myanmar, Phags-pa, fullwidth forms, Manichaean, Egyptian hieroglyphs and
// mathematical letters.
const STANDARD_BASES: readonly (readonly [number, number])[] = [
  [0x30, 0x30],
  [0x1000, 0x109f],
  [0x2018, 0x201d],
  [0x2100, 0x214f],
  [0x2200, 0x22ff],
  [0x2980, 0x29ff],
  [0x2a00, 0x2aff],
  [0x3000, 0x303f],
  [0x31c0, 0x31ef],
  ...IDEOGRAPHS,
  [0xa840, 0xa877],
  [0xa9e0, 0xa9ff],
  [0xaa60, 0xaa7f],
  [0xff00, 0xffef],
  [0x10ac0, 0x10aff],
  [0x13000, 0x143ff],
  [0x1d400, 0x1d7ff],
  [0x1db00, 0x1db1f],
]

const MONGOLIAN: readonly (readonly [number, number])[] = [
  [0x1800, 0x180a],
  [0x1810, 0x18af],
  [0x11660, 0x1167f],
]

// In a row, a joiner between letters of a script that joins is kept, so text in those scripts reads as
// written: Arabic and the other cursive scripts, and the Brahmic ones.
const JOINING_SCRIPTS: readonly (readonly [number, number])[] = [
  [0x0600, 0x08ff],
  [0x0900, 0x0dff],
  [0x0f00, 0x0fff],
  [0x1000, 0x109f],
  [0x1780, 0x17ff],
  [0x1800, 0x18af],
  [0xa840, 0xa87f],
  [0xa8e0, 0xa8ff],
  [0xfb50, 0xfdff],
  [0xfe70, 0xfeff],
  [0x10ac0, 0x10aff],
  [0x10b80, 0x10baf],
  [0x10d00, 0x10d3f],
  [0x10f30, 0x10f6f],
  [0x11000, 0x1114f],
  [0x1e900, 0x1e95f],
]

// A selector draws something only where Unicode defines a variant. In text a person approves only an
// emoji selector that changes the drawing is kept, since a redundant one, or one after each ideograph,
// can still carry data; in a row, one after a character of the right kind is kept.
function selectorShows(
  selector: number,
  before: number | undefined,
  after: number | undefined,
  strict: boolean,
): boolean {
  if (before === undefined) {
    return false
  }
  if (within(selector, EMOJI_SELECTORS)) {
    if (!strict) {
      return within(before, EMOJI_BASES)
    }
    if (within(before, KEYCAP_BASES)) {
      return selector === 0xfe0f && after === 0x20e3
    }
    return selector === 0xfe0f
      ? within(before, EMOJI_TEXT_DEFAULT)
      : within(before, EMOJI_EMOJI_DEFAULT)
  }
  if (strict) {
    return false
  }
  if (within(selector, STANDARD_SELECTORS)) {
    return within(before, STANDARD_BASES)
  }
  if (within(selector, IDEOGRAPHIC_SELECTORS)) {
    return within(before, IDEOGRAPHS)
  }
  return within(before, MONGOLIAN)
}

function isPictograph(c: number | undefined): boolean {
  return c !== undefined && c >= 0x80 && within(c, EMOJI_BASES)
}

// A joiner draws something only where it changes a shape. After a virama it picks a conjunct, half or
// explicit form. Between emoji, ZWJ makes one emoji; in text a person approves only between the parts
// of a recommended sequence. In the cursive scripts, ZWNJ keeps two letters that would join apart, and
// ZWJ joins a letter on a side it otherwise wouldn't; in a row, any joiner between their letters is kept.
function joinerShows(
  joiner: number,
  before: number | undefined,
  letter: number | undefined,
  after: number | undefined,
  strict: boolean,
): boolean {
  // A joiner beside another draws nothing more; the one sequence that needs two is taken whole.
  if (before === undefined || before === 0x200c || before === 0x200d) {
    return false
  }
  // Before or after a virama it picks the form of the cluster, and after a Khmer register shifter ZWNJ
  // keeps the shifter's own shape.
  if (
    within(before, VIRAMAS) ||
    (after !== undefined && within(after, VIRAMAS)) ||
    (joiner === 0x200c && within(before, KHMER_SHIFTERS))
  ) {
    return true
  }
  if (joiner === 0x200d) {
    const emoji = strict
      ? after !== undefined && ZWJ_PAIR_KEYS.has(pairKey(before, after))
      : (isPictograph(before) || before === 0xfe0f) && isPictograph(after)
    if (emoji) {
      return true
    }
  }
  // Whether the letters on either side would join without the joiner, and whether one of them changes
  // shape when it does; a tatweel joins but keeps its shape.
  const leftShapes = letter !== undefined && within(letter, JOINS_LEFT)
  const rightShapes = after !== undefined && within(after, JOINS_RIGHT)
  const leftJoins = leftShapes || (letter !== undefined && within(letter, JOIN_CAUSING))
  const rightJoins = rightShapes || (after !== undefined && within(after, JOIN_CAUSING))
  const shapes =
    (leftShapes || rightShapes) &&
    (joiner === 0x200c ? leftJoins && rightJoins : leftJoins !== rightJoins)
  if (strict) {
    return shapes
  }
  return (
    shapes ||
    (within(before, JOINING_SCRIPTS) && after !== undefined && within(after, JOINING_SCRIPTS))
  )
}

// ZWJ ZWNJ ZWJ between two letters that would join keeps their joined forms but breaks the ligature
// between them, Unicode's way to write a word without one, so the three are kept together.
// In text a person approves, only where a ligature forms: lam with alef. Between other letters the three
// change nothing a person sees.
function ligatureBreak(
  points: readonly number[],
  i: number,
  letter: number | undefined,
  strict: boolean,
): boolean {
  const after = points[i + 3] ?? 0
  return (
    points[i] === 0x200d &&
    points[i + 1] === 0x200c &&
    points[i + 2] === 0x200d &&
    letter !== undefined &&
    (strict
      ? within(letter, LAMS) && within(after, ALEFS)
      : within(letter, JOINS_LEFT) && within(after, JOINS_RIGHT))
  )
}

const LAMS: readonly (readonly [number, number])[] = [
  [0x0644, 0x0644],
  [0x06b5, 0x06b8],
]
const ALEFS: readonly (readonly [number, number])[] = [
  [0x0622, 0x0623],
  [0x0625, 0x0625],
  [0x0627, 0x0627],
]

const pairKey = (before: number, after: number) => before * 0x110000 + after
const ZWJ_PAIR_KEYS = new Set(ZWJ_PAIRS.map(([before, after]) => pairKey(before, after)))

const KHMER_SHIFTERS: readonly (readonly [number, number])[] = [[0x17c9, 0x17ca]]

// Tag characters spell nothing a person sees. The three subdivision flags Unicode recommends for
// general use are the only ones emoji fonts draw, so only they are kept; any other tags after a black
// flag would draw as the flag alone while carrying text.
const SUBDIVISION_FLAGS = ['gbeng', 'gbsct', 'gbwls'].map((tag) => [
  0x1f3f4,
  ...Array.from(tag, (ch) => 0xe0000 + (ch.codePointAt(0) ?? 0)),
  0xe007f,
])

function flagLength(points: readonly number[], i: number): number {
  const flag = SUBDIVISION_FLAGS.find((f) => f.every((c, k) => points[i + k] === c))
  return flag?.length ?? 0
}

/** Stands in for each hidden character in model-controlled text, where it was. */
export const HIDDEN_MARK = '◆'

/** A direction control reorders the text around it; a control character is one a terminal or
 *  interpreter acts on, such as a lone carriage return; a look-alike space is one a shell doesn't
 *  split on; an invisible character shows nothing. */
export type HiddenKind = 'direction' | 'control' | 'space' | 'invisible'

/** A hidden character of model-controlled text. */
export interface HiddenPart {
  codePoint: number
  kind: HiddenKind
}

/** Model-controlled text as chrome shows it: runs of text, and each hidden character in its place. */
export type ShownPart = string | HiddenPart

export interface ShownOptions {
  /** Keeps newlines for wrapping; otherwise they flatten to spaces. */
  multiline?: boolean
  /** For text a person approves: control characters and look-alike spaces are marked rather than
   *  passed or dropped, and a joiner or selector is kept only where it changes what is drawn. A lone
   *  carriage return ends a line for an interpreter, so the code after it would run unseen. */
  strict?: boolean
}

function within(c: number, ranges: readonly (readonly [number, number])[]): boolean {
  return ranges.some(([low, high]) => c >= low && c <= high)
}

// The line and paragraph separators end a line for some interpreters but draw inline, as a control does.
function isControl(c: number): boolean {
  return c < 0x20 || c === 0x7f || (c >= 0x80 && c <= 0x9f) || c === 0x2028 || c === 0x2029
}

/** Model-controlled text in the order it runs, with each hidden character in its place. Tabs become
 *  spaces, a carriage return before a newline goes with it, the line and paragraph separators break as
 *  a newline does, and other control characters are dropped, as a terminal would act on them, unless
 *  `strict` marks them. A joiner or selector is judged by its neighbors as shown, so one beside a mark
 *  is marked too. */
export function shownParts(
  s: string,
  { multiline = false, strict = false }: ShownOptions = {},
): ShownPart[] {
  const parts: ShownPart[] = []
  const points = Array.from(s, (ch) => ch.codePointAt(0) ?? 0)
  let run = ''
  // The code point shown just before, and the last one that isn't a mark joining looks past.
  let before: number | undefined
  let letter: number | undefined
  const keep = (c: number) => {
    run += String.fromCodePoint(c)
    before = c
    if (!within(c, TRANSPARENT)) {
      letter = c
    }
  }
  const mark = (codePoint: number, kind: HiddenKind) => {
    if (run) {
      parts.push(run)
      run = ''
    }
    parts.push({ codePoint, kind })
    before = undefined
    letter = undefined
  }
  const marked = (c: number) =>
    isControl(c) ||
    within(c, HIDDEN) ||
    within(c, SELECTORS) ||
    c === 0x200c ||
    c === 0x200d ||
    (strict && within(c, LOOKALIKE_SPACES))
  for (let i = 0; i < points.length; i++) {
    const c = points[i] ?? 0
    const next = points[i + 1]
    const after = next === undefined || marked(next) ? undefined : next
    const flag = c === 0x1f3f4 ? flagLength(points, i) : 0
    if (c === 0x0a || ((c === 0x2028 || c === 0x2029) && !strict)) {
      run += multiline ? '\n' : ' '
      before = undefined
      letter = undefined
    } else if (c === 0x09) {
      keep(0x20)
    } else if (c === 0x0d && next === 0x0a) {
      // The newline after it stands for both.
    } else if (isControl(c)) {
      if (strict) {
        mark(c, 'control')
      }
    } else if (strict && within(c, LOOKALIKE_SPACES)) {
      mark(c, 'space')
    } else if (flag > 0) {
      for (const point of points.slice(i, i + flag)) {
        keep(point)
      }
      i += flag - 1
    } else if (ligatureBreak(points, i, letter, strict)) {
      run += '\u200d\u200c\u200d'
      before = 0x200d
      i += 2
    } else if (c === 0x200c || c === 0x200d) {
      if (joinerShows(c, before, letter, after, strict)) {
        keep(c)
      } else {
        mark(c, 'invisible')
      }
    } else if (within(c, SELECTORS)) {
      if (selectorShows(c, before, next, strict)) {
        keep(c)
      } else {
        mark(c, 'invisible')
      }
    } else if (within(c, HIDDEN)) {
      mark(c, within(c, DIRECTION) ? 'direction' : 'invisible')
    } else {
      keep(c)
    }
  }
  if (run) {
    parts.push(run)
  }
  return parts
}

/** A hidden character's code point as it is written, such as U+202E. */
export function codePointLabel(c: number): string {
  return `U+${c.toString(16).toUpperCase().padStart(4, '0')}`
}

/** How many hidden characters model-controlled text shows, counted as `shownParts` marks them. */
export function hiddenCount(s: string, options?: ShownOptions): number {
  return shownParts(s, options).filter((part) => typeof part !== 'string').length
}

function joinShown(parts: ShownPart[]): string {
  let out = ''
  for (const part of parts) {
    out += typeof part === 'string' ? part : HIDDEN_MARK
  }
  return out
}

// Model-controlled text made safe for single-line chrome: newlines and tabs flatten to spaces.
export function sanitizeLabel(s: string, { strict = false }: { strict?: boolean } = {}): string {
  return joinShown(shownParts(s, { strict }))
}

// Multi-line variant: newlines survive for wrapping.
export function sanitizePanelText(
  s: string,
  { strict = false }: { strict?: boolean } = {},
): string {
  return joinShown(shownParts(s, { multiline: true, strict }))
}

const ESC = '\u001b'
const BEL = '\u0007'

// Drops a terminal's escape sequences (colors, cursor moves, titles), which
// sanitizePanelText alone would leave as stray "[31m" text.
export function stripTerminalEscapes(s: string): string {
  let out = ''
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== ESC) {
      out += s[i]
      continue
    }
    const kind = s[i + 1]
    if (kind === '[') {
      // A control sequence ends at its first byte from @ to ~.
      i += 2
      while (i < s.length && !(s.charCodeAt(i) >= 0x40 && s.charCodeAt(i) <= 0x7e)) {
        i++
      }
    } else if (kind === ']') {
      // An operating system command ends at BEL or at ESC \.
      i += 2
      while (i < s.length && s[i] !== BEL && !(s[i] === ESC && s[i + 1] === '\\')) {
        i++
      }
      if (s[i] === ESC) {
        i++
      }
    } else {
      i++
    }
  }
  return out
}

interface ArgStyle {
  valueClip: number
  totalClip: number
  /** Keeps a value's line breaks, as a script or heredoc needs them to read. */
  multiline?: boolean
}

const SALIENT_ARG_ORDER = [
  'command',
  'pattern',
  'path',
  'file_path',
  'glob',
  'url',
  'query',
  'output_mode',
  'question',
  'header',
]

// Omitted from summaries: too large to inline.
const ELIDED_ARGS = new Set(['content', 'new_string', 'old_string', 'edits', 'options'])

function clipArg(s: string, style: ArgStyle): string {
  // A script usually ends in a newline, which would read as a blank row before the closing parenthesis.
  const shaped = style.multiline ? s.replace(/\n+$/, '') : s.replaceAll('\n', ' ')
  if (style.valueClip <= 0) {
    return shaped
  }
  return clip(shaped, style.valueClip)
}

function sanitizeArg(s: string, style: ArgStyle): string {
  return style.multiline ? sanitizePanelText(s) : sanitizeLabel(s)
}

function displayArg(v: unknown, style: ArgStyle): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return sanitizeArg(clipArg(s ?? '', style), style)
}

function formatToolArgs(
  primary: string | undefined,
  argsJSON: string,
  style: ArgStyle,
  onlyPrimary = false,
): string {
  let m: Record<string, unknown>
  try {
    m = JSON.parse(argsJSON)
  } catch {
    return ''
  }
  if (!m || typeof m !== 'object' || Object.keys(m).length === 0) {
    return ''
  }

  const seen = new Set<string>()
  const parts: string[] = []
  const add = (k: string) => {
    if (!(k in m) || seen.has(k)) {
      return
    }
    seen.add(k)
    const v = m[k]
    // A key is the model's too, so it's shown as safely as a value.
    const key = sanitizeLabel(k)
    const rendered =
      typeof v === 'string'
        ? `${key}: "${clipArg(sanitizeArg(v, style), style)}"`
        : `${key}: ${displayArg(v, style)}`
    parts.push(rendered)
  }

  if (primary && primary in m) {
    seen.add(primary)
    parts.push(displayArg(m[primary], style))
    if (onlyPrimary) {
      return style.totalClip <= 0 ? (parts[0] ?? '') : clip(parts[0] ?? '', style.totalClip)
    }
  }
  for (const k of SALIENT_ARG_ORDER) {
    add(k)
  }
  const rest = Object.keys(m)
    .filter((k) => !ELIDED_ARGS.has(k) && !seen.has(k))
    .sort()
  for (const k of rest) {
    add(k)
  }

  // A multi-line value ends its own row, so a comma-joined tail would dangle off its last line.
  const joined = parts.join(style.multiline && parts.some((p) => p.includes('\n')) ? '\n' : ', ')
  if (style.totalClip <= 0) {
    return joined
  }
  return clip(joined, style.totalClip)
}

// The row it sits in ends it with an ellipsis wherever the row ends, so the cap
// only keeps a huge argument out of the DOM; it is past any row's width.
const SUMMARY_MAX_CHARS = 300

// One-line argument summary for a collapsed tool header; `onlyPrimary` is a header's `argOnly`.
export function summarizeToolArgs(
  primary: string | undefined,
  argsJSON: string,
  onlyPrimary = false,
): string {
  return formatToolArgs(
    primary,
    argsJSON,
    { valueClip: 0, totalClip: SUMMARY_MAX_CHARS },
    onlyPrimary,
  )
}

// Unclipped form for an expanded block, line breaks kept.
export function fullToolArgs(primary: string | undefined, argsJSON: string): string {
  return formatToolArgs(primary, argsJSON, { valueClip: 0, totalClip: 0, multiline: true })
}

/** A running call as it hangs under its folded run: a command as `$ command`, line breaks
 *  kept, and any other call as its header. */
export function runningCallLabel(name: string, argsJSON: string): string {
  const header = toolHeaderFor(name)
  if (name === 'Bash') {
    let command: unknown
    try {
      command = JSON.parse(argsJSON)?.command
    } catch {
      command = undefined
    }
    if (typeof command === 'string' && command !== '') {
      return `$ ${displayArg(command, { valueClip: 0, totalClip: 0, multiline: true })}`
    }
  }
  const args = summarizeToolArgs(header.arg, argsJSON, header.argOnly)
  return args ? `${header.label}(${args})` : header.label
}

// limitToolResult appends this to an oversized result; summaries cut it off
// before counting.
const TOOL_OUTPUT_TRUNCATION_MARKER = '\n\n... output truncated to '

function trimToolOutputNotice(body: string): [string, boolean] {
  const i = body.lastIndexOf(TOOL_OUTPUT_TRUNCATION_MARKER)
  if (i >= 0) {
    return [body.slice(0, i).replace(/\n+$/, ''), true]
  }
  return [body, false]
}

function summarizeToolResult(result: string, t: ToolStrings): string {
  const trimmed = result.replace(/\n+$/, '')
  if (trimmed.trim() === '') {
    return t.noOutput
  }
  const lines = trimmed.split('\n')
  return t.firstLine(clip((lines[0] ?? '').trim(), 100), lines.length - 1)
}

// Failures are recorded in-band as "Error: …"; history carries no flag.
function isErrorResult(text: string): boolean {
  return text.trim().startsWith('Error:')
}

const RIPGREP_ERROR_PREFIX = 'ripgrep error (exit '

// The results a coding agent records for a call it did not run, written for the
// model to read. A person sees a verdict in their place.
const REJECTED_TOOL_USE =
  "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file)."
const SUBAGENT_REJECTED_TOOL_USE =
  'Permission for this tool use was denied. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).'
const REJECTED_FEEDBACK_PREFIXES = [
  `${REJECTED_TOOL_USE} To tell you how to proceed, the user said:\n`,
  `${SUBAGENT_REJECTED_TOOL_USE} The user said:\n`,
]
// Older sessions recorded a denial as an error naming what was denied.
const USER_DENIED_PREFIX = 'Error: user denied '
const UNATTENDED_TOOL_USE =
  'Permission for this tool use was denied. It requires approval, and this session has no approval surface'
const USER_INTERRUPTED_TOOL = 'The user interrupted '
const USER_INTERRUPTED_TOOL_END = ' before it finished.'
const LEGACY_USER_INTERRUPTED_TOOL = 'Tool execution was interrupted by the user.'

/** The feedback a person gave when they declined the call, or null for a call they didn't decline. */
export function parseRejection(result: string): { feedback: string } | null {
  const body = result.trim()
  for (const prefix of REJECTED_FEEDBACK_PREFIXES) {
    if (body.startsWith(prefix)) {
      return { feedback: body.slice(prefix.length) }
    }
  }
  if (body.startsWith(REJECTED_TOOL_USE) || body.startsWith(SUBAGENT_REJECTED_TOOL_USE)) {
    return { feedback: '' }
  }
  if (body.startsWith(USER_DENIED_PREFIX)) {
    const rest = body.slice(USER_DENIED_PREFIX.length)
    const colon = rest.indexOf(': ')
    return { feedback: colon === -1 ? '' : rest.slice(colon + 2) }
  }
  return null
}

/** A call that needed approval in a session nobody could answer it in. */
export function isUnattendedToolUse(result: string): boolean {
  return result.trim().startsWith(UNATTENDED_TOOL_USE)
}

/** A call the person's stop cut off before it finished. */
export function isUserInterruptedTool(result: string): boolean {
  const body = result.trim()
  return (
    body === LEGACY_USER_INTERRUPTED_TOOL ||
    (body.startsWith(USER_INTERRUPTED_TOOL) && body.endsWith(USER_INTERRUPTED_TOOL_END))
  )
}

/** A call that didn't run, as the person declined it, nobody could approve it, or a stop cut it off. */
export function resultNotRun(result: string): boolean {
  return !!parseRejection(result) || isUnattendedToolUse(result) || isUserInterruptedTool(result)
}

/** The result as a person reads it: a verdict in place of the text written for the model. */
export function shownResult(
  name: string,
  args: string,
  result: string,
  t: ToolStrings = defaultToolStrings,
): string {
  const rejection = parseRejection(result)
  if (rejection) {
    const path = editPath(name, args)
    if (path && name === 'EditFile') {
      return t.rejectedUpdate(path, rejection.feedback)
    }
    if (path && name === 'WriteFile') {
      return t.rejectedWrite(path, rejection.feedback)
    }
    return t.rejected(rejection.feedback)
  }
  if (isUnattendedToolUse(result)) {
    return t.unattended
  }
  if (isUserInterruptedTool(result)) {
    // By the tool's own name, as the agent recorded it.
    return t.userInterrupted(name)
  }
  return result
}

function editPath(name: string, args: string): string {
  if (name !== 'EditFile' && name !== 'WriteFile') {
    return ''
  }
  try {
    const a: unknown = JSON.parse(args)
    const path = a && typeof a === 'object' ? (a as Record<string, unknown>)['path'] : undefined
    return typeof path === 'string' ? path : ''
  } catch {
    return ''
  }
}

// Whether a recorded result is a failure, per tool-specific in-band formats.
export function resultFailed(name: string, result: string): boolean {
  const body = result.trim()
  // A person's no is their answer, not a failure; a call nobody could approve did fail.
  if (parseRejection(body)) {
    return false
  }
  if (isUnattendedToolUse(body)) {
    return true
  }
  switch (name) {
    case 'Bash': {
      if (bashExitCode(body)[2]) {
        return true
      }
      return isErrorResult(body) && !body.includes('\n')
    }
    case 'WebFetch':
      return webFetchFailed(body)
    case 'GrepSearch':
      return body.startsWith(RIPGREP_ERROR_PREFIX) || isErrorResult(body)
    default:
      return isErrorResult(body)
  }
}

function webFetchFailed(body: string): boolean {
  if (body.startsWith('Error ')) {
    return true
  }
  const m = body.match(/^HTTP (\d+)/)
  if (m) {
    return Number(m[1]) >= 400
  }
  return false
}

// Splits off the "... (…)" footer a tool adds when it caps itself.
function trailingNote(body: string): [string, string] {
  const i = body.lastIndexOf('\n')
  const last = body.slice(i + 1)
  if (last.startsWith('... (')) {
    return [body.slice(0, Math.max(i, 0)), last]
  }
  return [body, '']
}

function contentLines(body: string): [string[], string] {
  const [rest, note] = trailingNote(body)
  if (rest === '') {
    return [[], note]
  }
  return [rest.split('\n'), note]
}

function readFileSummary(body: string, t: ToolStrings): string {
  if (body === '(empty file)') {
    return t.emptyFile
  }
  if (body.startsWith('Read image ')) {
    return t.readImage
  }
  const [lines, note] = contentLines(body)
  let more = 0
  const m = note.match(/^\.\.\. \(truncated, (\d+) more lines\)/)
  if (m) {
    more = Number(m[1])
  }
  return t.readLines(lines.length, more)
}

// Path off a `path:line:text` ripgrep match; context lines and separators
// report null.
const GREP_CONTENT_PATH = /^(.+?):\d+:/

function grepMatchPath(line: string, lineNums: boolean): string | null {
  if (!lineNums) {
    const i = line.indexOf(':')
    return i >= 0 ? line.slice(0, i) : null
  }
  return GREP_CONTENT_PATH.exec(line)?.[1] ?? null
}

function grepSearchSummary(argsJSON: string, body: string, t: ToolStrings): string {
  if (body === 'No matches found.' || body === 'No results after applying offset.') {
    return t.noMatches
  }
  if (body.startsWith(RIPGREP_ERROR_PREFIX)) {
    return summarizeToolResult(body, t)
  }
  const [lines, note] = contentLines(body)
  let outputMode = ''
  let lineNums = true
  try {
    const a = JSON.parse(argsJSON)
    outputMode = a.output_mode ?? ''
    if (typeof a.n === 'boolean') {
      lineNums = a.n
    }
  } catch {
    // summary still renders without arg context
  }

  let s: string
  if (outputMode === 'content') {
    const files = new Set<string>()
    let matches = 0
    for (const l of lines) {
      const path = grepMatchPath(l, lineNums)
      if (path === null) {
        continue
      }
      matches++
      files.add(path)
    }
    s = t.foundMatches(matches, files.size)
  } else if (outputMode === 'count') {
    let total = 0
    for (const l of lines) {
      const i = l.lastIndexOf(':')
      const tail = i >= 0 ? l.slice(i + 1) : l
      const n = Number.parseInt(tail, 10)
      if (!Number.isNaN(n)) {
        total += n
      }
    }
    s = t.foundMatches(total, lines.length)
  } else {
    s = t.foundFiles(lines.length)
  }
  return note === '' ? s : t.truncated(s)
}

function globSearchSummary(body: string, t: ToolStrings): string {
  if (body === 'No files matched the pattern.') {
    return t.noFilesMatched
  }
  const [lines, note] = contentLines(body)
  const s = t.foundFiles(lines.length)
  return note === '' ? s : t.truncated(s)
}

// Splits a Bash result into output and the exit code from the "Exit code: N"
// footer; ok=false for a successful run (no footer).
export function bashExitCode(body: string): [string, number, boolean] {
  let i = body.lastIndexOf('\nExit code: ')
  if (i < 0) {
    if (!body.startsWith('Exit code: ')) {
      return [body, 0, false]
    }
    i = 0
  }
  const footer = body.slice(i).replace(/^\n/, '')
  const m = footer.match(/^Exit code: (\d+)/)
  const code = m ? Number(m[1]) : 0
  return [body.slice(0, i).replace(/\n+$/, ''), code, true]
}

function bashSummary(body: string, t: ToolStrings): string {
  if (body === '(no output)') {
    return t.noOutput
  }
  const [out, code, ok] = bashExitCode(body)
  if (!ok) {
    return summarizeToolResult(body, t)
  }
  return t.exitCode(code, out === '' ? 0 : out.split('\n').length)
}

function webFetchSummary(body: string, t: ToolStrings): string {
  const m = body.match(/^HTTP (\d+)/)
  if (!m) {
    return summarizeToolResult(body, t)
  }
  const status = Number(m[1])
  const sep = body.indexOf('\n\n')
  if (sep < 0) {
    return clip(body.split('\n')[0] ?? '', 100)
  }
  const rest = body.slice(sep + 2)
  return t.httpStatus(status, rest.split('\n').length)
}

export interface ToolSummaryOptions {
  /** The edit tools' own summary; passed in to keep this module free of the diff one. */
  editSummary?: (toolName: string, argsJSON: string, strings: ToolStrings) => string
  strings?: ToolStrings
}

// Condenses a finished tool call to one line from only the recorded triple.
export function toolSummary(
  name: string,
  args: string,
  result: string,
  isError: boolean,
  { editSummary, strings: t = defaultToolStrings }: ToolSummaryOptions = {},
): string {
  if (resultNotRun(result)) {
    return summarizeToolResult(shownResult(name, args, result, t), t)
  }
  const [body, spilled] = trimToolOutputNotice(result.replace(/\n+$/, ''))
  if (isError || body.trim() === '' || isErrorResult(body)) {
    return summarizeToolResult(result, t)
  }
  let s: string
  switch (name) {
    case 'EditFile':
    case 'WriteFile': {
      const e = editSummary?.(name, args, t) ?? ''
      return e !== '' ? e : summarizeToolResult(result, t)
    }
    case 'ReadFile':
      s = readFileSummary(body, t)
      break
    case 'GrepSearch':
      s = grepSearchSummary(args, body, t)
      break
    case 'GlobSearch':
      s = globSearchSummary(body, t)
      break
    case 'Bash':
      s = bashSummary(body, t)
      break
    case 'WebFetch':
      s = webFetchSummary(body, t)
      break
    // The first line says which monitor started and when it expires; the rest is addressed to the model.
    case 'Monitor':
      s = body.split('\n', 1)[0] ?? ''
      break
    default:
      return summarizeToolResult(result, t)
  }
  return spilled ? t.outputTruncated(s) : s
}

type RollupClause = keyof Omit<ToolStrings['rollup'], 'sentence'>

const ROLLUP_CATEGORIES: [(name: string) => boolean, RollupClause][] = [
  [(n) => n === 'GrepSearch' || n === 'GlobSearch', 'searched'],
  [(n) => n === 'ReadFile', 'read'],
  [(n) => n === 'Bash', 'ranCommands'],
  [(n) => n === 'WebFetch', 'fetched'],
  [(n) => n === 'Skill', 'loadedSkills'],
  [(n) => n === 'SendMessage', 'sentMessages'],
  [(n) => n.startsWith('mcp__'), 'calledMcpTools'],
  [() => true, 'ranTools'],
]

// Tools whose calls carry standalone weight in a transcript; they end a
// rollup run instead of folding into it (mirrors fs_transcript.go).
const NON_GROUPABLE_TOOLS = new Set(['EditFile', 'WriteFile', 'TodoWrite', 'Task', 'Monitor'])

export function isGroupableTool(name: string): boolean {
  return !NON_GROUPABLE_TOOLS.has(name)
}

// "Searched for 7 patterns, read 6 files"
export function rollupSentence(names: string[], t: ToolStrings = defaultToolStrings): string {
  const parts = rollupClauses(names, t)
  return parts.length === 0 ? '' : t.rollup.sentence(parts)
}

// ["searched for 7 patterns", "read 6 files"]: the clauses rollupSentence joins.
export function rollupClauses(names: string[], t: ToolStrings = defaultToolStrings): string[] {
  const counts = ROLLUP_CATEGORIES.map(() => 0)
  for (const name of names) {
    for (let i = 0; i < ROLLUP_CATEGORIES.length; i++) {
      const cat = ROLLUP_CATEGORIES[i]
      if (cat?.[0](name)) {
        counts[i] = (counts[i] ?? 0) + 1
        break
      }
    }
  }
  const parts: string[] = []
  for (let i = 0; i < counts.length; i++) {
    const n = counts[i] ?? 0
    if (n > 0) {
      const cat = ROLLUP_CATEGORIES[i]
      if (cat) {
        parts.push(t.rollup[cat[1]](n))
      }
    }
  }
  return parts
}

const ACTIVE_CLAUSES: Record<
  Exclude<RollupClause, 'calledMcpTools'>,
  keyof ToolStrings['rollupActive']
> = {
  searched: 'searching',
  read: 'reading',
  ranCommands: 'runningCommands',
  fetched: 'fetching',
  loadedSkills: 'loadingSkills',
  sentMessages: 'sendingMessages',
  ranTools: 'runningTools',
}

// Server names cannot contain "__", so the first one ends the server.
function toolServer(name: string): string {
  return name.startsWith('mcp__') ? (name.slice('mcp__'.length).split('__')[0] ?? '') : ''
}

// ["searching for 7 patterns", "calling linear 2 times"]: rollupClauses in the tense of a run
// that may still be working, with one clause per tool server.
export function runClauses(
  names: string[],
  running: boolean,
  t: ToolStrings = defaultToolStrings,
): string[] {
  const clauses = new Map<string, { category: number; server: string; count: number }>()
  for (const name of names) {
    const category = ROLLUP_CATEGORIES.findIndex(([matches]) => matches(name))
    // Grouped by the server's own name, so two servers whose names only look alike stay apart, and shown
    // as safely as the model's text.
    const server = toolServer(name)
    const key = `${category}:${server}`
    const clause = clauses.get(key) ?? {
      category,
      server: sanitizeLabel(server, { strict: true }),
      count: 0,
    }
    clauses.set(key, { ...clause, count: clause.count + 1 })
  }
  return [...clauses.values()]
    .sort((a, b) => a.category - b.category)
    .map(({ category, server, count }) => {
      const clause = ROLLUP_CATEGORIES[category]?.[1] ?? 'ranTools'
      if (clause === 'calledMcpTools') {
        return t.rollupServer[running ? 'calling' : 'called'](server, count)
      }
      return running ? t.rollupActive[ACTIVE_CLAUSES[clause]](count) : t.rollup[clause](count)
    })
}

// Renderable agent colors, ordered for auto-assignment (red last so it keeps
// its error connotation longest).
export const AGENT_COLOR_NAMES = [
  'blue',
  'green',
  'yellow',
  'purple',
  'cyan',
  'orange',
  'pink',
  'red',
] as const

const AGENT_COLOR_HEX: Record<string, string> = {
  red: '#ef4444',
  blue: '#3b82f6',
  green: '#22c55e',
  yellow: '#eab308',
  purple: '#a855f7',
  orange: '#f97316',
  pink: '#ec4899',
  cyan: '#06b6d4',
}

// Hex for an agent color name; null falls back to default chrome styling.
export function agentColorHex(name: string | undefined): string | null {
  return name ? (AGENT_COLOR_HEX[name] ?? null) : null
}
