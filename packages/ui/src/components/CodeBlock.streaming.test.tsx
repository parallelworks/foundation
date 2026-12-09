// @vitest-environment jsdom
// A block whose code streams in: each chunk drawn in one commit, colored as the whole block reads,
// redrawing only the line still arriving.
import '@testing-library/jest-dom/vitest'
import { render, waitFor } from '@testing-library/react'
import { Profiler } from 'react'
import { type BundledLanguage, createHighlighter } from 'shiki'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { CODE_SAMPLES } from '../test/codeSamples'
import { CodeBlock } from './CodeBlock'
import { CodeTokenizer, load } from './codeHighlight'
import { CODE_THEMES } from './codeTheme'

// Every line drawn, counted by its text.
const drawn = vi.hoisted(() => new Map<string, number>())
vi.mock('./CodeLine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./CodeLine')>()
  return {
    ...actual,
    CodeLine: (props: Parameters<typeof actual.CodeLine>[0]) => {
      drawn.set(props.text, (drawn.get(props.text) ?? 0) + 1)
      return actual.CodeLine(props)
    },
  }
})

// The names a fence gives them, and the sample of each.
const SAMPLES: Record<string, string> = {
  ts: CODE_SAMPLES['typescript'] ?? '',
  bash: CODE_SAMPLES['bash'] ?? '',
  yaml: CODE_SAMPLES['yaml'] ?? '',
  python: CODE_SAMPLES['python'] ?? '',
  html: CODE_SAMPLES['html'] ?? '',
}
const LANGUAGES = Object.keys(SAMPLES)

// Shiki on its own, reading each code whole from its first line, as nothing streamed: a
// highlighter for each language, as the page has.
const whole = new Map<string, Awaited<ReturnType<typeof createHighlighter>>>()
beforeAll(async () => {
  for (const lang of LANGUAGES) {
    whole.set(
      lang,
      await createHighlighter({
        themes: CODE_THEMES,
        langs: [lang],
        engine: createJavaScriptRegexEngine({ forgiving: true }),
      }),
    )
  }
}, 60_000)

afterEach(() => {
  vi.restoreAllMocks()
  drawn.clear()
})

type Shown = { text: string; color: string; fontStyle: string }[]

const rows = (container: HTMLElement) => [...container.querySelectorAll('code > span > span')]

/** Each line's tokens as the block shows them. */
function shown(container: HTMLElement): Shown[] {
  return rows(container).map((row) =>
    [...row.children].map((token) => ({
      text: token.textContent ?? '',
      color: (token as HTMLElement).style.color,
      fontStyle: (token as HTMLElement).style.fontStyle,
    })),
  )
}

/** Each line's tokens as a whole block of `code` reads. */
function wholeBlock(code: string, lang: string): Shown[] {
  const { tokens } = (
    whole.get(lang) as Awaited<ReturnType<typeof createHighlighter>>
  ).codeToTokens(code.replace(/\n$/, ''), {
    lang: lang as BundledLanguage,
    themes: { light: CODE_THEMES[0].name ?? '', dark: CODE_THEMES[1].name ?? '' },
  })
  return tokens.map((line) =>
    line.map((token) => ({
      text: token.content,
      color: token.htmlStyle?.['color'] ?? '',
      fontStyle: token.htmlStyle?.['--shiki-light-font-style'] === 'italic' ? 'italic' : '',
    })),
  )
}

// Grows unevenly, 1, 2, 3, 5 and 8 characters at a time, so chunks end inside a token, inside a
// line and inside a construct that spans lines, at a different place on each pass.
function chunks(code: string): string[] {
  const out: string[] = []
  const sizes = [1, 2, 3, 5, 8]
  for (let at = 0, i = 0; at < code.length; i++) {
    at = Math.min(code.length, at + (sizes[i % sizes.length] ?? 1))
    out.push(code.slice(0, at))
  }
  return out
}

describe('CodeBlock streaming', () => {
  it.each(LANGUAGES)(
    'colors %s in the commit that draws each chunk, as the whole block reads',
    async (lang) => {
      const code = SAMPLES[lang] ?? ''
      let commits = 0
      const view = (part: string, streaming = true) => (
        <Profiler id="block" onRender={() => commits++}>
          <CodeBlock code={part} language={lang} streaming={streaming} />
        </Profiler>
      )
      const [first = '', ...rest] = chunks(code)
      const { container, rerender } = render(view(first))
      // The first chunk waits for the language's grammar; each one after is colored as it is drawn.
      await waitFor(() => expect(shown(container)).toEqual(wholeBlock(first, lang)))
      for (const part of rest) {
        commits = 0
        rerender(view(part))
        expect({ part, commits }).toEqual({ part, commits: 1 })
        expect(shown(container)).toEqual(wholeBlock(part, lang))
      }
      commits = 0
      rerender(view(code, false))
      expect(commits).toBe(1)
      expect(shown(container)).toEqual(wholeBlock(code, lang))
    },
    30_000,
  )

  it('draws again only the line still arriving, once a chunk, never the lines above it', async () => {
    const code = Array.from({ length: 30 }, (_, i) => `step_${i}: "value ${i}" # note ${i}\n`).join(
      '',
    )
    const { container, rerender } = render(<CodeBlock code="s" language="yaml" streaming />)
    await waitFor(() => expect(rows(container)[0]?.firstElementChild).not.toBeNull())
    let before = ''
    for (let at = 7; at < code.length + 7; at += 7) {
      const part = code.slice(0, at)
      drawn.clear()
      rerender(<CodeBlock code={part} language="yaml" streaming />)
      const settled = before.replace(/\n$/, '').split('\n').slice(0, -1)
      for (const line of settled) {
        expect({ line, drawn: drawn.get(line) ?? 0 }).toEqual({ line, drawn: 0 })
      }
      const arriving = part.replace(/\n$/, '').split('\n').at(-1) ?? ''
      expect({ arriving, drawn: drawn.get(arriving) }).toEqual({ arriving, drawn: 1 })
      before = part
    }
  }, 30_000)

  it('colors code that changed other than at its end as a whole block of it reads', async () => {
    const first = '/*\nvalue\n'
    const changed = '//\nvalue\n'
    const { container, rerender } = render(<CodeBlock code={first} language="ts" streaming />)
    await waitFor(() => expect(shown(container)).toEqual(wholeBlock(first, 'ts')))
    rerender(<CodeBlock code={changed} language="ts" streaming />)
    // The second line is the same one word, but no longer inside a comment.
    expect(shown(container)[1]).not.toEqual(wholeBlock(first, 'ts')[1])
    expect(shown(container)).toEqual(wholeBlock(changed, 'ts'))
  })

  it('colors the next block of code that finished streaming from what the stream worked out', async () => {
    const code = 'finished: "streaming"\nkept: true # once\n'
    const streamed = render(<CodeBlock code="f" language="yaml" streaming />)
    await waitFor(() => expect(rows(streamed.container)[0]?.firstElementChild).not.toBeNull())
    for (const part of chunks(code)) {
      streamed.rerender(<CodeBlock code={part} language="yaml" streaming />)
    }
    streamed.rerender(<CodeBlock code={code} language="yaml" />)
    expect(shown(streamed.container)).toEqual(wholeBlock(code, 'yaml'))
    streamed.unmount()

    const tokenize = vi.spyOn(CodeTokenizer.prototype, 'tokenize')
    const again = render(<CodeBlock code={code} language="yaml" />)
    // In the commit that draws it, with nothing tokenized again.
    expect(shown(again.container)).toEqual(wholeBlock(code, 'yaml'))
    expect(tokenize).not.toHaveBeenCalled()
  })

  it('never colors a block let go of while its grammar loads', async () => {
    const tokenize = vi.spyOn(CodeTokenizer.prototype, 'tokenize')
    const { unmount } = render(<CodeBlock code={'fn main() {}\n'} language="rust" streaming />)
    unmount()
    await load('rust')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(tokenize).not.toHaveBeenCalled()
  })
})
