// Writes src/ai/agent/hiddenTables.ts from Unicode data files, for the hidden-character rules in
// src/ai/agent/toolfmt.ts. Download these files of one Unicode release into a directory, then run
//   node scripts/hidden-tables.mjs <dir> > src/ai/agent/hiddenTables.ts && biome format --write src/ai/agent
// emoji/emoji-variation-sequences.txt, emoji/emoji-data.txt, emoji/emoji-zwj-sequences.txt,
// ucd/extracted/DerivedJoiningType.txt and ucd/IndicSyllabicCategory.txt.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2]
if (!dir) {
  console.error('usage: node scripts/hidden-tables.mjs <directory of Unicode data files>')
  process.exit(1)
}

function lines(file) {
  return readFileSync(join(dir, file), 'utf8')
    .split('\n')
    .map((line) => line.split('#')[0]?.trim() ?? '')
    .filter(Boolean)
    .map((line) => line.split(';').map((field) => field.trim()))
}

function points(field) {
  const [low, high] = field.split('..').map((hex) => Number.parseInt(hex, 16))
  const out = []
  for (let c = low; c <= (high ?? low); c++) {
    out.push(c)
  }
  return out
}

function version(file) {
  const first = readFileSync(join(dir, file), 'utf8').split('\n')[0] ?? ''
  return /-(\d+\.\d+)/.exec(first)?.[1] ?? 'unknown'
}

function ranges(set) {
  const out = []
  for (const c of [...set].sort((a, b) => a - b)) {
    const last = out.at(-1)
    if (last && c === last[1] + 1) {
      last[1] = c
    } else {
      out.push([c, c])
    }
  }
  return out
}

const hex = (c) => `0x${c.toString(16)}`

const KEYCAP_BASES = new Set([
  0x23, 0x2a, 0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39,
])

const presentation = new Set()
for (const [field, property] of lines('emoji-data.txt')) {
  if (property === 'Emoji_Presentation') {
    for (const c of points(field)) {
      presentation.add(c)
    }
  }
}

const textDefault = new Set()
const emojiDefault = new Set()
for (const [sequence] of lines('emoji-variation-sequences.txt')) {
  const base = Number.parseInt(sequence.split(/\s+/)[0], 16)
  if (presentation.has(base)) {
    emojiDefault.add(base)
  } else if (!KEYCAP_BASES.has(base)) {
    textDefault.add(base)
  }
}

// The pairs a ZWJ joins in a recommended emoji sequence: checked as pairs, since the parts of two
// sequences side by side would draw as two emoji with a ZWJ that does nothing.
const zwjPairs = new Set()
for (const [sequence] of lines('emoji-zwj-sequences.txt')) {
  const seq = sequence.split(/\s+/).map((h) => Number.parseInt(h, 16))
  seq.forEach((c, i) => {
    if (c !== 0x200d) {
      return
    }
    zwjPairs.add(`${seq[i - 1]}:${seq[i + 1]}`)
    // The same sequence is often written without its presentation selector.
    if (seq[i - 1] === 0xfe0f) {
      zwjPairs.add(`${seq[i - 2]}:${seq[i + 1]}`)
    }
  })
}

// The scripts whose letters join, and the blocks of combining marks that can sit on them.
const JOINING_BLOCKS = [
  [0x0300, 0x036f],
  [0x0590, 0x08ff],
  [0x1800, 0x18af],
  [0x1ab0, 0x1aff],
  [0x1dc0, 0x1dff],
  [0x20d0, 0x20ff],
  [0xa840, 0xa87f],
  [0xfb1d, 0xfdff],
  [0xfe20, 0xfe2f],
  [0xfe70, 0xfeff],
  [0x10ac0, 0x10aff],
  [0x10b80, 0x10baf],
  [0x10d00, 0x10d3f],
  [0x10ec0, 0x10eff],
  [0x10f30, 0x10faf],
  [0x1e900, 0x1e95f],
]
const inJoiningBlock = (c) => JOINING_BLOCKS.some(([low, high]) => c >= low && c <= high)

const joinsLeft = new Set()
const joinsRight = new Set()
const joinCausing = new Set()
const transparent = new Set()
for (const [field, type] of lines('DerivedJoiningType.txt')) {
  for (const c of points(field)) {
    if (type === 'D' || type === 'L') {
      joinsLeft.add(c)
    }
    if (type === 'D' || type === 'R') {
      joinsRight.add(c)
    }
    // ZWJ is the joiner itself, judged on its own.
    if (type === 'C' && c !== 0x200d) {
      joinCausing.add(c)
    }
    if (type === 'T' && inJoiningBlock(c)) {
      transparent.add(c)
    }
  }
}

const viramas = new Set()
for (const [field, category] of lines('IndicSyllabicCategory.txt')) {
  if (category === 'Virama' || category === 'Invisible_Stacker') {
    for (const c of points(field)) {
      viramas.add(c)
    }
  }
}

const tables = [
  [
    'EMOJI_TEXT_DEFAULT',
    textDefault,
    'Variation bases drawn as text by default, which U+FE0F turns into emoji; the keycap bases have a rule of their own.',
  ],
  [
    'EMOJI_EMOJI_DEFAULT',
    emojiDefault,
    'Variation bases drawn as emoji by default, which U+FE0E turns into text.',
  ],
  ['JOINS_LEFT', joinsLeft, 'Letters that join to the letter after them: dual and left joining.'],
  [
    'JOINS_RIGHT',
    joinsRight,
    'Letters that join to the letter before them: dual and right joining.',
  ],
  [
    'JOIN_CAUSING',
    joinCausing,
    'Characters that make their neighbors join, such as the tatweel, without changing shape themselves.',
  ],
  [
    'TRANSPARENT',
    transparent,
    'Marks in the joining scripts, and combining marks, that joining looks past.',
  ],
  [
    'VIRAMAS',
    viramas,
    'Viramas and invisible stackers, after which a joiner picks a conjunct, half or explicit form.',
  ],
]

const out = [
  `// Generated by scripts/hidden-tables.mjs from Unicode ${version('DerivedJoiningType.txt')} data for the`,
  '// hidden-character rules in toolfmt.ts. Regenerate with that script when a Unicode release changes them.',
  '',
]
for (const [name, set, comment] of tables) {
  out.push(`// ${comment}`)
  out.push(`export const ${name}: readonly (readonly [number, number])[] = [`)
  for (const [low, high] of ranges(set)) {
    out.push(`  [${hex(low)}, ${hex(high)}],`)
  }
  out.push(']', '')
}
out.push(
  '// The pairs a ZWJ joins in a recommended emoji sequence, written with or without U+FE0F before it.',
  'export const ZWJ_PAIRS: readonly (readonly [number, number])[] = [',
)
for (const pair of [...zwjPairs]
  .map((key) => key.split(':').map(Number))
  .sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
  out.push(`  [${hex(pair[0])}, ${hex(pair[1])}],`)
}
out.push(']', '')
process.stdout.write(out.join('\n'))
