// @vitest-environment jsdom
// A block whose code streams in: the lines it draws again as each chunk lands, and colors that end
// as a whole block's would.
import '@testing-library/jest-dom/vitest'
import { code as highlighter } from '@streamdown/code'
import { render, waitFor } from '@testing-library/react'
import { type BundledLanguage, createHighlighter } from 'shiki'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { CodeBlock } from './CodeBlock'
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

const LANGUAGES = ['ts', 'bash', 'yaml']

// Shiki on its own, reading each code whole from its first line, as nothing streamed.
let whole: Awaited<ReturnType<typeof createHighlighter>>
beforeAll(async () => {
  await import('./codeHighlight')
  whole = await createHighlighter({
    themes: CODE_THEMES,
    langs: LANGUAGES,
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  })
}, 60_000)

afterEach(() => {
  vi.restoreAllMocks()
  drawn.clear()
})

type Shown = { text: string; color: string }[]

const rows = (container: HTMLElement) => [...container.querySelectorAll('code > span > span')]

/** Each line's tokens as the block shows them. */
function shown(container: HTMLElement): Shown[] {
  return rows(container).map((row) =>
    [...row.children].map((token) => ({
      text: token.textContent ?? '',
      color: (token as HTMLElement).style.color,
    })),
  )
}

/** Each line's tokens as a whole block of `code` reads. */
function wholeBlock(code: string, lang: string): Shown[] {
  const { tokens } = whole.codeToTokens(code.replace(/\n$/, ''), {
    lang: lang as BundledLanguage,
    themes: { light: CODE_THEMES[0].name ?? '', dark: CODE_THEMES[1].name ?? '' },
  })
  return tokens.map((line) =>
    line.map((token) => ({ text: token.content, color: token.htmlStyle?.['color'] ?? '' })),
  )
}

// The code each highlighting result came back for.
function trackResults() {
  const results: string[] = []
  const original = highlighter.highlight.bind(highlighter)
  vi.spyOn(highlighter, 'highlight').mockImplementation((options, onReady) => {
    const ready = original(options, (later) => {
      results.push(options.code)
      onReady?.(later)
    })
    if (ready) {
      results.push(options.code)
    }
    return ready
  })
  return results
}

/** Waits until the block shows the highlighting of the code it holds now. */
async function landed(container: HTMLElement, results: string[], code: string) {
  const source = code.replace(/\n$/, '')
  await waitFor(() => {
    expect(results).toContain(source)
    expect(rows(container).every((row) => !row.textContent || row.firstElementChild)).toBe(true)
  })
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

const SPANNING: Record<string, string> = {
  ts: [
    '/* A comment that',
    '   runs over lines */',
    'const greeting = `hello',
    '${name}',
    'there` // done',
    'const n = 42',
    '',
  ].join('\n'),
  bash: [
    'cat <<EOF > out.txt',
    'line one $HOME',
    '# not a comment here',
    'EOF',
    'echo "done" # end',
    '',
  ].join('\n'),
  yaml: [
    'run: |',
    '  set -e',
    '  # not a comment here',
    '  make build',
    'next: "value" # end',
    'list:',
    '  - a',
    '',
  ].join('\n'),
}

describe('CodeBlock streaming', () => {
  it.each(LANGUAGES)(
    'colors %s as it streams in, line by line, as the whole block reads',
    async (lang) => {
      const code = SPANNING[lang] ?? ''
      const expected = wholeBlock(code, lang)
      const results = trackResults()
      const { container, rerender } = render(<CodeBlock code="" language={lang} streaming />)
      for (const part of chunks(code)) {
        rerender(<CodeBlock code={part} language={lang} streaming />)
        await landed(container, results, part)
        // The line still arriving reads differently until it ends; every line above it is final.
        const settled = part.replace(/\n$/, '').split('\n').length - 1
        expect(shown(container).slice(0, settled)).toEqual(expected.slice(0, settled))
      }
      rerender(<CodeBlock code={code} language={lang} />)
      await waitFor(() => expect(shown(container)).toEqual(expected))
    },
    30_000,
  )

  it('draws again only the line still arriving, never the lines above it', async () => {
    const code = Array.from({ length: 30 }, (_, i) => `step_${i}: "value ${i}" # note ${i}\n`).join(
      '',
    )
    const results = trackResults()
    const { container, rerender } = render(<CodeBlock code="" language="yaml" streaming />)
    let before = ''
    for (let at = 7; at < code.length + 7; at += 7) {
      const part = code.slice(0, at)
      drawn.clear()
      rerender(<CodeBlock code={part} language="yaml" streaming />)
      await landed(container, results, part)
      const settled = before.replace(/\n$/, '').split('\n').slice(0, -1)
      for (const line of settled) {
        expect({ line, drawn: drawn.get(line) ?? 0 }).toEqual({ line, drawn: 0 })
      }
      const arriving = part.replace(/\n$/, '').split('\n').at(-1) ?? ''
      expect(drawn.get(arriving)).toBeGreaterThan(0)
      before = part
    }
  }, 30_000)

  it('colors code that changed other than at its end as a whole block of it reads', async () => {
    const first = '/*\nvalue\n'
    const changed = '//\nvalue\n'
    const results = trackResults()
    const { container, rerender } = render(<CodeBlock code={first} language="ts" streaming />)
    await landed(container, results, first)
    expect(shown(container)).toEqual(wholeBlock(first, 'ts'))
    rerender(<CodeBlock code={changed} language="ts" streaming />)
    await landed(container, results, changed)
    // The second line is the same one word, but no longer inside a comment.
    expect(shown(container)[1]).not.toEqual(wholeBlock(first, 'ts')[1])
    expect(shown(container)).toEqual(wholeBlock(changed, 'ts'))
  })

  it('keeps the colors of a block that finished streaming for the next block of that code', async () => {
    const code = 'finished: "streaming"\nkept: true # once\n'
    const results = trackResults()
    const streamed = render(<CodeBlock code="" language="yaml" streaming />)
    for (const part of chunks(code)) {
      streamed.rerender(<CodeBlock code={part} language="yaml" streaming />)
      await landed(streamed.container, results, part)
    }
    const highlightsBeforeDone = results.length
    streamed.rerender(<CodeBlock code={code} language="yaml" />)
    await waitFor(() => expect(results.length).toBeGreaterThan(highlightsBeforeDone))
    expect(shown(streamed.container)).toEqual(wholeBlock(code, 'yaml'))
    streamed.unmount()

    const highlight = vi.mocked(highlighter.highlight)
    highlight.mockClear()
    const again = render(<CodeBlock code={code} language="yaml" />)
    await waitFor(() => expect(highlight).toHaveBeenCalled())
    expect(highlight.mock.results[0]?.value).not.toBeNull()
    await waitFor(() => expect(shown(again.container)).toEqual(wholeBlock(code, 'yaml')))
  })

  it('stops highlighting a block let go of while its code streams in', async () => {
    const results = trackResults()
    const { container, rerender, unmount } = render(
      <CodeBlock code={'a: 1\n'} language="yaml" streaming />,
    )
    await landed(container, results, 'a: 1\n')
    const highlight = vi.mocked(highlighter.highlight)
    highlight.mockClear()
    const error = vi.spyOn(console, 'error')
    rerender(<CodeBlock code={'a: 1\nb: 2\n'} language="yaml" streaming />)
    unmount()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(highlight).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })
})
