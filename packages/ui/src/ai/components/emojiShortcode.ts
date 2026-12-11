const CLOSED_SHORTCODE = /:([^\s:]+):$/
// Two characters past the colon before anything is offered, so a colon in prose opens nothing.
const TYPING_SHORTCODE = /(?:^|\s):([^\s:]{2,})$/
const MAX_SHOWN = 8

/** Emoji by shortcode, without colons. */
export type EmojiTable = Readonly<Record<string, string>>

export interface EmojiShortcode {
  name: string
  emoji: string
}

const sortedShortcodes = new WeakMap<EmojiTable, EmojiShortcode[]>()
const allShortcodes = (table: EmojiTable) => {
  let sorted = sortedShortcodes.get(table)
  if (!sorted) {
    sorted = Object.keys(table)
      .sort()
      .map((name) => ({ name, emoji: table[name] ?? '' }))
    sortedShortcodes.set(table, sorted)
  }
  return sorted
}

/** The `:shortcode` being typed: the word that ends at `caret` and opens with a colon, with
 *  at least two characters after it and no closing colon yet. A caret inside a word reads as
 *  editing it, not typing it, so it offers nothing. */
export function typingShortcode(
  text: string,
  caret: number,
): { query: string; start: number } | null {
  if (/\S/.test(text.charAt(caret))) {
    return null
  }
  const name = TYPING_SHORTCODE.exec(text.slice(0, caret))?.[1]
  if (!name) {
    return null
  }
  return { query: name.toLowerCase(), start: caret - name.length - 1 }
}

/** The shortcodes for `query`: names that start with it before names that only contain it,
 *  and the shorter first within each, so `ey` leads with `eye` rather than a long name that
 *  merely holds it. */
export function emojiMatches(table: EmojiTable, query: string): EmojiShortcode[] {
  const prefix: EmojiShortcode[] = []
  const contains: EmojiShortcode[] = []
  for (const shortcode of allShortcodes(table)) {
    if (shortcode.name.startsWith(query)) {
      prefix.push(shortcode)
    } else if (shortcode.name.includes(query)) {
      contains.push(shortcode)
    }
  }
  const shorterFirst = (a: EmojiShortcode, b: EmojiShortcode) => a.name.length - b.name.length
  return [...prefix.sort(shorterFirst), ...contains.sort(shorterFirst)].slice(0, MAX_SHOWN)
}

/** When `next` is `previous` with one colon typed before `caret`, and that colon closes a known
 *  `:shortcode:`, the text with the emoji in its place and the caret just after it. Text that
 *  arrives in one piece, such as a paste, stays as written. */
export function closeShortcode(
  table: EmojiTable,
  previous: string,
  next: string,
  caret: number,
): { text: string; caret: number } | null {
  if (
    next.length !== previous.length + 1 ||
    next[caret - 1] !== ':' ||
    next.slice(0, caret - 1) + next.slice(caret) !== previous
  ) {
    return null
  }
  const before = next.slice(0, caret)
  const match = CLOSED_SHORTCODE.exec(before)
  // Only a whole word counts, so the colons of a URL or a time are left alone.
  if (!match?.[1] || (match.index > 0 && !/\s/.test(before[match.index - 1] ?? ''))) {
    return null
  }
  const name = match[1].toLowerCase()
  const emoji = Object.hasOwn(table, name) ? table[name] : undefined
  if (emoji === undefined) {
    return null
  }
  return {
    text: before.slice(0, match.index) + emoji + next.slice(caret),
    caret: match.index + emoji.length,
  }
}
