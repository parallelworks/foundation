// @vitest-environment jsdom
// A reply streaming a code fence: while the fence is open its code is read from the text, not
// parsed, and every chunk draws exactly what parsing it draws.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, render } from '@testing-library/react'
import { type Components, defaultComponents } from 'streamdown'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { CODE_SAMPLES } from '../test/codeSamples'
import { load } from './codeHighlight'
import Markdown, { preloadMarkdown } from './Markdown'

// Off, every block is parsed as it was before fences were read from the text.
const reading = vi.hoisted(() => ({ on: true, used: 0 }))
vi.mock('./markdownFence', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./markdownFence')>()
  return {
    ...actual,
    openFence: (block: string) => {
      if (!reading.on) {
        return null
      }
      const fence = actual.openFence(block)
      if (fence) {
        reading.used++
      }
      return fence
    },
  }
})

const LANGUAGES = ['ts', 'tsx', 'python', 'go', 'bash', 'yaml', 'rust', 'html', 'sql', 'json', 'c']

beforeAll(async () => {
  // Drawn by the renderer from the first chunk, never by the text shown while it loads.
  await preloadMarkdown()
  // Colored as each chunk is drawn, whichever block draws first.
  await Promise.all(LANGUAGES.map((language) => load(language)))
}, 60_000)

afterEach(() => {
  cleanup()
  reading.on = true
  vi.restoreAllMocks()
})

const sample = (name: string) => CODE_SAMPLES[name] ?? ''

// Replies as an agent writes them: prose around fences of every shape the renderer reads.
const REPLIES: string[] = [
  `Here is the loader:\n\n\`\`\`ts\n${sample('typescript')}\`\`\`\n\nIt reads the transcript.`,
  `\`\`\`go\n${sample('go')}\`\`\`\n`,
  `Run this:\n\n\`\`\`bash\n${sample('bash')}\`\`\`\n\nThen check the output.\n\n\`\`\`yaml\n${sample('yaml')}\`\`\``,
  `A page:\n\n\`\`\`html\n${sample('html')}\`\`\`\n\nAnd its query:\n\n\`\`\`sql\n${sample('sql')}\`\`\`\n`,
  `\`\`\`python startLine=40\n${sample('python')}\`\`\`\n`,
  `\`\`\`rust noLineNumbers\n${sample('rust')}\`\`\`\n`,
  `\`\`\`tsx title="Row.tsx" {1,3}\n${sample('tsx')}\`\`\`\n`,
  `~~~c\n${sample('c')}~~~\n\nCompiled with gcc.`,
  `\`\`\`\`markdown\n${sample('markdown')}\`\`\`\`\n`,
  `\`\`\`json\n${sample('json')}\n\`\`\``,
  `Indented:\n\n  \`\`\`go\n    func main() {}\n  fmt.Println(1)\n no\n  \`\`\`\n`,
  `   \`\`\`\n     five spaces\n  two\n   \`\`\`\n`,
  `\`\`\`go\n\n\nfunc afterBlankLines() {}\n\n\n\`\`\`\n`,
  `\`\`\`text\n<div class="x">raw</div>\n&amp; &lt; \\* $$x^2$$ **not bold**\n| a | b |\n|---|---|\n\`\`\`\n`,
  `\`\`\`go\n\tif err != nil {\n\t\treturn err\n\t}\n\`\`\`\n`,
  `\`\`\`ts\nconst s = \`\`\`not a fence\`\`\`\n  \`\`\` still code\n\`\`\`\n`,
  `\`\`\`\nno language at all\n\`\`\`\n`,
  `\`\`\`unknownlang\nplain words here\n\`\`\`\n`,
  `\`\`\`yaml\nkey: value   \ntrailing:    \n\`\`\`\n`,
  `- step one\n\n  \`\`\`bash\n  make build\n  \`\`\`\n\n- step two\n`,
  `> quoted\n> \`\`\`go\n> x := 1\n> \`\`\`\n`,
  `\`\`\`go\r\nwindows := true\r\n\`\`\`\r\n`,
  `\`\`\`math\nx^2\n\`\`\`\n`,
  `\`\`\`mermaid\ngraph TD; A-->B;\n\`\`\`\n`,
  `\`\`\`go &amp;\nx := 1\n\`\`\`\n`,
  `First:\n\n\`\`\`go\na := 1\n\`\`\`\n\nSecond:\n\n\`\`\`go\nb := 2\n\`\`\`\n\nThird, never closed:\n\n\`\`\`go\nc := 3\nd := 4\n`,
  `\`\`\`ts\n${'x'.repeat(400)}\n${'const a = 1 // '.repeat(30)}\n\`\`\`\n`,
  `Unicode:\n\n\`\`\`python\nprint("héllo wörld ✓ 你好")\n# ${'—'.repeat(20)}\n\`\`\`\n`,
  `\`\`\`ts\n${Array.from({ length: 80 }, (_, i) => `export const value${i} = ${i} // line ${i}`).join('\n')}\n\`\`\`\n`,
]

// Chunks of 18 to 34 characters, as replies arrive, and a character at a time around each fence's
// first line, where the fence starts being read from the text.
function prefixes(text: string): string[] {
  const out: string[] = []
  let at = 0
  for (let k = 0; at < text.length; k++) {
    const fence = text.slice(Math.max(0, at - 8), at + 8).match(/```|~~~/)
    at = Math.min(text.length, at + (fence ? 1 : 18 + ((k * 13) % 17)))
    out.push(text.slice(0, at))
  }
  return out
}

// React's ids count every element that asked for one, so they are numbered here as they appear.
function withIds(html: string): string {
  const ids = new Map<string, number>()
  return html.replace(/_r_[0-9a-z]+_/g, (id) => {
    if (!ids.has(id)) {
      ids.set(id, ids.size)
    }
    return `id${ids.get(id)}`
  })
}

function stream(text: string, on: boolean) {
  reading.on = on
  const view = render(<Markdown isStreaming>{''}</Markdown>)
  const html: string[] = []
  for (const part of prefixes(text)) {
    reading.on = on
    view.rerender(<Markdown isStreaming>{part}</Markdown>)
    html.push(withIds(view.container.innerHTML))
  }
  reading.on = on
  view.rerender(<Markdown isStreaming={false}>{text}</Markdown>)
  html.push(withIds(view.container.innerHTML))
  view.unmount()
  return html
}

describe('Markdown streaming a code fence', () => {
  it.each(REPLIES.map((reply, i) => [i, reply] as const))(
    'draws reply %i the same at every chunk as parsing each one',
    async (_, reply) => {
      await act(async () => {})
      const read = stream(reply, true)
      const parsed = stream(reply, false)
      expect(read).toHaveLength(parsed.length)
      read.forEach((html, i) => {
        expect({ chunk: i, html }).toEqual({ chunk: i, html: parsed[i] })
      })
    },
    60_000,
  )

  it('reads most chunks of those replies from the text', () => {
    reading.used = 0
    let chunks = 0
    for (const reply of REPLIES) {
      chunks += prefixes(reply).length
      stream(reply, true)
    }
    expect(reading.used).toBeGreaterThan(chunks / 3)
  }, 60_000)

  it('parses an open fence once its first line is in, and once more as it closes', () => {
    // The renderer's own `pre` draws once for each parse of the fence.
    const pre = vi.spyOn(defaultComponents, 'pre')
    const code = sample('go')
    const reply = `\`\`\`go\n${code}\`\`\`\n`
    const view = render(<Markdown isStreaming>{'```go\n'}</Markdown>)
    const firstLine = pre.mock.calls.length
    const lines = code.split('\n')
    for (let i = 1; i <= lines.length; i++) {
      view.rerender(<Markdown isStreaming>{`\`\`\`go\n${lines.slice(0, i).join('\n')}`}</Markdown>)
    }
    expect(pre.mock.calls.length).toBe(firstLine)
    expect(view.container.querySelector('code')?.textContent).toContain(lines.at(-2))
    view.rerender(<Markdown isStreaming>{reply}</Markdown>)
    expect(pre.mock.calls.length).toBe(firstLine + 1)
  })

  it.each<[string, Components]>([
    ['code', { code: ({ children }) => <code data-own>{children}</code> }],
    ['pre', { pre: ({ children }) => <pre data-own>{children}</pre> }],
  ])('draws an open fence’s code in a host’s own %s', (_, components) => {
    const view = render(
      <Markdown isStreaming components={components}>
        {'```go\nx := 1\ny := 2\n'}
      </Markdown>,
    )
    expect(view.container.querySelector('[data-own]')?.textContent).toContain('x := 1\ny := 2')
  })
})
