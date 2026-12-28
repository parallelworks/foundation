import { describe, expect, it } from 'vitest'
import { rehypePlugins, remarkPlugins } from './MarkdownImpl'
import { processorFor } from './markdownCache'
import { openFence } from './markdownFence'

interface Node {
  type: string
  tagName?: string
  value?: string
  children?: Node[]
}

const textOf = (node: Node): string =>
  node.type === 'text' ? (node.value ?? '') : (node.children ?? []).map(textOf).join('')

/** The code of each fenced block the renderer's pipeline draws from `markdown`. */
function parsedCode(markdown: string): string[] {
  const processor = processorFor(remarkPlugins, rehypePlugins)
  const tree = processor.runSync(processor.parse(markdown), markdown) as Node
  const codes: string[] = []
  const visit = (node: Node, inPre: boolean) => {
    if (node.type === 'element' && node.tagName === 'code' && inPre) {
      codes.push(textOf(node))
    }
    for (const child of node.children ?? []) {
      visit(child, inPre || (node.type === 'element' && node.tagName === 'pre'))
    }
  }
  visit(tree, false)
  return codes
}

const OPENERS = ['```go\n', '  ```go\n', '~~~\n', ' ````js startLine=3\n', '   ~~~~ yaml\n']

// Every text of up to five of these characters after each opener.
function bodies(): string[] {
  let level = ['']
  const all = ['']
  for (let length = 1; length <= 5; length++) {
    level = level.flatMap((body) => ['a', '\n', ' ', '`', '~', '\t'].map((ch) => body + ch))
    all.push(...level)
  }
  return all
}

describe('openFence', () => {
  it('reads the code of every fence it reads as the pipeline parses it, the first line the same', () => {
    let read = 0
    // Every body after one opener has the same first line, so each is parsed once, after the loop.
    const heads = new Set<string>()
    for (const opener of OPENERS) {
      for (const body of bodies()) {
        const block = opener + body
        const fence = openFence(block)
        if (!fence) {
          continue
        }
        read++
        expect({ block, code: [fence.code] }).toEqual({ block, code: parsedCode(block) })
        expect(block.startsWith(`${fence.head}\n`)).toBe(true)
        heads.add(fence.head)
      }
    }
    for (const head of heads) {
      expect(parsedCode(head)).toEqual([''])
    }
    // Most of them: those it leaves to the parser hold a line that might close the fence.
    expect(read).toBeGreaterThan(20_000)
  }, 120_000)

  it.each([
    ['a fence that closes', '```go\nx := 1\n```\n'],
    ['a fence whose first line is still arriving', '```go'],
    ['text before the fence', 'Run:\n```go\nx\n'],
    ['a fence in a list', '- ```go\n  x\n'],
    ['a fence in a quote', '> ```go\n> x\n'],
    ['four spaces in, which is code of another kind', '    ```go\n    x\n'],
    ['a tab in, which is four spaces', '\t```go\nx\n'],
    ['backticks in a backtick fence’s info', '```go `x`\ny\n'],
    ['an escape in the info', '```go\\*\ny\n'],
    ['a character reference in the info', '```&#103;o\ny\n'],
    ['carriage returns', '```go\r\nx\r\n'],
    ['a NUL', '```go\nx\0y\n'],
    ['math, which KaTeX draws', '```math\nx^2\n'],
    ['a diagram', '```Mermaid\ngraph TD\n'],
    ['tabs where the indentation is taken off', '  ```go\n\tx\n'],
  ])('leaves %s to the parser', (_, block) => {
    expect(openFence(block)).toBeNull()
  })

  it('takes off as much indentation as the fence has, and no more', () => {
    expect(openFence('  ```go\n    four\n  two\n one\nnone\n')?.code).toBe(
      '  four\ntwo\none\nnone\n',
    )
  })

  // Line and paragraph separators are text to the parser, not line breaks.
  it.each([
    ['2028', 0x2028],
    ['2029', 0x2029],
  ])('takes no indentation off after U+%s', (_, point) => {
    const block = `  \`\`\`go\n  x${String.fromCharCode(point)}  y\n`
    expect(openFence(block)?.code).toBe(parsedCode(block)[0])
  })

  it('drops an empty first line as the parser does, and ends the code with a line break', () => {
    expect(openFence('```go\n\n\nx')?.code).toBe('\nx\n')
    expect(openFence('```go\n')).toEqual({ head: '```go', code: '' })
  })
})
