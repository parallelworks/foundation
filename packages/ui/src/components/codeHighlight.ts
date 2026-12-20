// Highlighting for CodeBlock. CodeBlock imports this module only once it renders, so the
// highlighter never rides along in a page chunk, and a language's grammar loads with the first
// block written in it.
import {
  type BundledLanguage,
  type BundledTheme,
  bundledLanguages,
  bundledLanguagesInfo,
  createHighlighter,
  type GrammarState,
  getTokenStyleObject,
  type ThemedToken,
} from 'shiki'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { CODE_THEME } from './codeTheme'

/** A token's text and the CSS properties it is drawn with. */
export interface CodeToken {
  content: string
  color?: string
  fontStyle?: 'italic'
  fontWeight?: 'bold'
  textDecoration?: string
}

type Highlighter = Awaited<ReturnType<typeof createHighlighter>>

// Loaded under its own name, where shiki's types name only the themes it bundles.
const THEME = CODE_THEME.name as BundledTheme

const engine = createJavaScriptRegexEngine({ forgiving: true })

const ALIASES: Record<string, string> = Object.fromEntries(
  bundledLanguagesInfo.flatMap((info) => (info.aliases ?? []).map((alias) => [alias, info.id])),
)

/** The grammar `language` names, or null for one the highlighter doesn't know, which reads as
 *  plain text. */
function grammarFor(language: string): BundledLanguage | null {
  const name = language.trim().toLowerCase()
  const id = ALIASES[name] ?? name
  return Object.hasOwn(bundledLanguages, id) ? (id as BundledLanguage) : null
}

// A highlighter for each language, holding that grammar and those it embeds alone, so a block
// reads the same whichever languages the page loaded before it.
const loading = new Map<string, Promise<void>>()
const loaded = new Map<string, Highlighter>()

/** Whether `language` names a grammar, where any other reads as plain text. */
export function hasGrammar(language: string): boolean {
  return grammarFor(language) !== null
}

/** Whether `language`'s code can be highlighted now, without waiting. */
export function isReady(language: string): boolean {
  const id = grammarFor(language)
  return id === null || loaded.has(id)
}

/** Loads `language`'s grammar. */
export function load(language: string): Promise<void> {
  const id = grammarFor(language)
  if (id === null) {
    return Promise.resolve()
  }
  let pending = loading.get(id)
  if (!pending) {
    pending = createHighlighter({ themes: [CODE_THEME], langs: [id], engine }).then(
      (highlighter) => {
        loaded.set(id, highlighter)
      },
    )
    loading.set(id, pending)
  }
  return pending
}

/** A line's tokens as CodeBlock draws them. Both code themes set the same colors and styles, so
 *  the code is tokenized once, with the light one, and its colors are the code's in either mode. */
export function toCodeLine(line: ThemedToken[]): CodeToken[] {
  return line.map((token) => {
    const style = getTokenStyleObject(token)
    const color = style['color']
    const textDecoration = style['text-decoration']
    return {
      content: token.content,
      ...(color ? { color } : {}),
      ...(style['font-style'] === 'italic' ? { fontStyle: 'italic' as const } : {}),
      ...(style['font-weight'] === 'bold' ? { fontWeight: 'bold' as const } : {}),
      ...(textDecoration ? { textDecoration } : {}),
    }
  })
}

const plain = (source: string) => source.split(/\r?\n/).map((content) => [{ content }])

/** Tokens for code that grows at its end, as code that streams in does. The whole lines it shares
 *  with the code it was last given keep their tokens, and the grammar picks up where the last of
 *  them left it, so each line reads exactly as it does in the whole block. */
export class CodeTokenizer {
  private language: string | undefined
  private source: string | undefined
  private rows: CodeToken[][] = []
  // The code through the last newline tokenized, its lines' tokens, and the grammar's state after them.
  private settled = ''
  private done: CodeToken[][] = []
  private state: GrammarState | undefined
  // The line after them as it read last, which keeps its tokens once it ends unchanged.
  private tail: { text: string; row: CodeToken[] } | undefined

  /** Whether it has tokenized any code yet. */
  get started(): boolean {
    return this.source !== undefined
  }

  /** Each line's tokens, or null until the language's grammar has loaded. */
  tokenize(source: string, language: string): CodeToken[][] | null {
    if (source === this.source && language === this.language) {
      return this.rows
    }
    const id = grammarFor(language)
    if (id === null) {
      this.rows = plain(source)
    } else {
      const highlighter = loaded.get(id)
      if (!highlighter) {
        return null
      }
      if (language !== this.language || !source.startsWith(this.settled)) {
        this.settled = ''
        this.done = []
        this.state = undefined
        this.tail = undefined
      }
      const tokenize = (code: string) =>
        highlighter.codeToTokensBase(code, {
          lang: id,
          theme: THEME,
          ...(this.state ? { grammarState: this.state } : {}),
        })
      const end = source.lastIndexOf('\n')
      if (end + 1 > this.settled.length) {
        // The lines after those settled, without the line break that ends the last of them.
        const fresh = source.slice(
          this.settled.length,
          source[end - 1] === '\r' && end - 1 >= this.settled.length ? end - 1 : end,
        )
        const lines = tokenize(fresh)
        this.state = highlighter.getLastGrammarState(lines)
        // A line cut between a carriage return and its newline read the return as text.
        const first = fresh.split('\n', 1)[0] ?? ''
        const tail = this.tail?.text === first && !first.endsWith('\r') ? this.tail.row : undefined
        this.tail = undefined
        lines.forEach((line, i) => {
          this.done.push(i === 0 && tail ? tail : toCodeLine(line))
        })
        this.settled = source.slice(0, end + 1)
      }
      const text = source.slice(end + 1)
      const row = this.tail?.text === text ? this.tail.row : toCodeLine(tokenize(text)[0] ?? [])
      this.tail = { text, row }
      this.rows = [...this.done, row]
    }
    this.language = language
    this.source = source
    return this.rows
  }
}

// Whole blocks' tokens, by language and code, kept within a budget of tokens.
const CACHE_COST = 300_000
const CACHE_ENTRIES = 5_000
const cache = new Map<string, { cost: number; rows: CodeToken[][] }>()
let cacheCost = 0

const cacheKey = (source: string, language: string) => `${grammarFor(language) ?? ''}\n${source}`

/** The tokens of a whole block of this code that were worked out before, if they are kept. */
export function cachedHighlight(source: string, language: string): CodeToken[][] | undefined {
  const key = cacheKey(source, language)
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
  }
  return hit?.rows
}

function remember(key: string, rows: CodeToken[][], length: number) {
  let cost = rows.length + Math.ceil(length / 64)
  for (const row of rows) {
    cost += row.length
  }
  cache.set(key, { cost, rows })
  cacheCost += cost
  while ((cacheCost > CACHE_COST || cache.size > CACHE_ENTRIES) && cache.size > 1) {
    const [oldest, entry] = cache.entries().next().value as [string, { cost: number }]
    cache.delete(oldest)
    cacheCost -= entry.cost
  }
}

/** Each line's tokens for a whole block of code, kept for the next block of the same code, or
 *  null until the language's grammar has loaded. A block that streamed in passes the tokenizer
 *  it streamed through, which has most of its lines already. */
export function highlight(
  source: string,
  language: string,
  tokenizer = new CodeTokenizer(),
): CodeToken[][] | null {
  const kept = cachedHighlight(source, language)
  if (kept) {
    return kept
  }
  const rows = tokenizer.tokenize(source, language)
  if (rows) {
    remember(cacheKey(source, language), rows, source.length)
  }
  return rows
}
