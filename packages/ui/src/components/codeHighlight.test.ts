import { type BundledLanguage, createHighlighter, type ThemeRegistration } from 'shiki'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { CODE_SAMPLES, CRLF_SAMPLE } from '../test/codeSamples'
import { type CodeToken, CodeTokenizer, load, toCodeLine } from './codeHighlight'
import { CODE_THEMES } from './codeTheme'

// Every piece of code the highlighter tokenizes, as the highlighter is handed it.
const tokenized = vi.hoisted(() => [] as string[])
vi.mock('shiki', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shiki')>()
  return {
    ...actual,
    createHighlighter: async (...args: Parameters<typeof actual.createHighlighter>) => {
      const highlighter = await actual.createHighlighter(...args)
      const base = highlighter.codeToTokensBase.bind(highlighter)
      highlighter.codeToTokensBase = (code, options) => {
        tokenized.push(code)
        return base(code, options)
      }
      return highlighter
    },
  }
})

const engine = () => createJavaScriptRegexEngine({ forgiving: true })

const theme = (name: string, comment: string): ThemeRegistration => ({
  name,
  type: 'light',
  fg: 'var(--text)',
  bg: 'var(--bg)',
  tokenColors: [
    { scope: ['comment', 'punctuation.definition.comment'], settings: { fontStyle: comment } },
    { scope: ['storage.type'], settings: { fontStyle: 'bold underline' } },
    { scope: ['string'], settings: { fontStyle: 'strikethrough' } },
  ],
})

describe('toCodeLine', () => {
  it('reads the italics, bold, underline and strikethrough a theme sets', async () => {
    const custom = theme('a-light', 'italic')
    const highlighter = await createHighlighter({
      themes: [custom],
      langs: ['ts'],
      engine: engine(),
    })
    const [tokens = []] = highlighter.codeToTokensBase(`const s = 'x' // note`, {
      lang: 'ts',
      theme: custom,
    })
    const line = toCodeLine(tokens)
    const find = (text: string) => line.find((token) => token.content.includes(text))
    expect(find('note')).toMatchObject({ fontStyle: 'italic' })
    expect(find('const')).toMatchObject({ fontWeight: 'bold', textDecoration: 'underline' })
    expect(find('x')).toMatchObject({ textDecoration: 'line-through' })
    // Code the theme sets no style for carries none.
    const plain = find(' s ')
    expect(plain).toEqual({ content: plain?.content, color: 'var(--text)' })
  })
})

describe('the code themes', () => {
  // So the light theme's colors and styles are the code's in either mode.
  it('set the same colors and styles in light and dark', () => {
    expect(CODE_THEMES[1].tokenColors).toEqual(CODE_THEMES[0].tokenColors)
  })
})

const LANGUAGES = Object.keys(CODE_SAMPLES)

// Shiki on its own, reading code whole from its first line, in the light and dark code themes
// together, as the page drew every block before it streamed: a highlighter for each language,
// holding that grammar alone, so markdown's fences read the same whichever languages are loaded.
const whole = new Map<string, Awaited<ReturnType<typeof createHighlighter>>>()
beforeAll(async () => {
  for (const lang of LANGUAGES) {
    whole.set(
      lang,
      await createHighlighter({ themes: CODE_THEMES, langs: [lang], engine: engine() }),
    )
  }
  await Promise.all(LANGUAGES.map(load))
}, 120_000)

beforeEach(() => {
  tokenized.length = 0
})

/** Each line's tokens as a whole block of `code` was drawn: the light theme's color and styles. */
function drawnWhole(code: string, lang: string): CodeToken[][] {
  const highlighter = whole.get(lang)
  if (!highlighter) {
    throw new Error(`no highlighter for ${lang}`)
  }
  const { tokens } = highlighter.codeToTokens(code, {
    lang: lang as BundledLanguage,
    themes: { light: CODE_THEMES[0].name ?? '', dark: CODE_THEMES[1].name ?? '' },
  })
  return tokens.map((line) =>
    line.map(({ content, htmlStyle = {} }) => {
      const color = htmlStyle['color']
      const decoration = htmlStyle['--shiki-light-text-decoration']
      return {
        content,
        ...(color ? { color } : {}),
        ...(htmlStyle['--shiki-light-font-style'] === 'italic' ? { fontStyle: 'italic' } : {}),
        ...(htmlStyle['--shiki-light-font-weight'] === 'bold' ? { fontWeight: 'bold' } : {}),
        ...(decoration && decoration !== 'inherit' ? { textDecoration: decoration } : {}),
      }
    }),
  )
}

/** The prefixes of `code` that a stream of chunks `sizes` long, in turn, delivers. */
function prefixes(code: string, sizes: number[]): string[] {
  const out: string[] = []
  for (let at = 0, i = 0; at < code.length; i++) {
    at = Math.min(code.length, at + (sizes[i % sizes.length] ?? 1))
    out.push(code.slice(0, at))
  }
  return out
}

/** The first prefix the tokenizer reads otherwise than the whole block of it, if any. */
function firstMismatch(lang: string, stream: string[]) {
  const tokenizer = new CodeTokenizer()
  for (const prefix of stream) {
    const streamed = tokenizer.tokenize(prefix, lang)
    const expected = drawnWhole(prefix, lang)
    try {
      expect(streamed).toEqual(expected)
    } catch {
      return { prefix, streamed, expected }
    }
  }
  return undefined
}

describe('code streamed through one tokenizer', () => {
  it.each([...LANGUAGES, 'crlf'])(
    'reads %s at every prefix as the whole block of that prefix',
    (lang) => {
      const code = lang === 'crlf' ? CRLF_SAMPLE : (CODE_SAMPLES[lang] ?? '')
      const language = lang === 'crlf' ? 'typescript' : lang
      expect(code.length).toBeGreaterThan(100)
      // A character at a time, then in uneven chunks that end inside a token, inside a line and
      // inside a construct that spans lines, each at a different place.
      expect(firstMismatch(language, prefixes(code, [1]))).toBeUndefined()
      expect(firstMismatch(language, prefixes(code, [1, 2, 3, 5, 8, 13]))).toBeUndefined()
      expect(firstMismatch(language, prefixes(code, [7, 40, 2]))).toBeUndefined()
    },
    60_000,
  )

  it('reads code that changed other than at its end as the whole block of it', () => {
    const tokenizer = new CodeTokenizer()
    expect(tokenizer.tokenize('/*\nvalue\nnext', 'typescript')).toEqual(
      drawnWhole('/*\nvalue\nnext', 'typescript'),
    )
    // The second line is the same word, but no longer inside a comment.
    expect(tokenizer.tokenize('//\nvalue\nnext', 'typescript')).toEqual(
      drawnWhole('//\nvalue\nnext', 'typescript'),
    )
    expect(tokenizer.tokenize('//\nvalue\nnext', 'python')).toEqual(
      drawnWhole('//\nvalue\nnext', 'python'),
    )
  })

  it('keeps the tokens of the lines it read before, the one that just ended included', () => {
    const tokenizer = new CodeTokenizer()
    const before = tokenizer.tokenize('const a = 1\nconst b', 'ts') ?? []
    const after = tokenizer.tokenize('const a = 1\nconst b\nconst c', 'ts') ?? []
    expect(after[0]).toBe(before[0])
    expect(after[1]).toBe(before[1])
    expect(tokenizer.tokenize('const a = 1\nconst b\nconst c', 'ts')).toBe(after)
  })

  it('tokenizes each line once as it ends, and only the line still arriving again', () => {
    const code = Array.from(
      { length: 200 },
      (_, i) => `  if err := load(ctx, "step ${i}"); err != nil { return err } // ${i}\n`,
    ).join('')
    const stream = prefixes(code, [25])
    const tokenizer = new CodeTokenizer()
    for (const prefix of stream) {
      tokenizer.tokenize(prefix, 'go')
    }
    const longest = Math.max(...code.split('\n').map((line) => line.length))
    const read = tokenized.reduce((sum, piece) => sum + piece.length, 0)
    // Reading the whole block again for every chunk would read it about 280 times over.
    expect(read).toBeLessThanOrEqual(code.length + stream.length * longest)
  })
})
