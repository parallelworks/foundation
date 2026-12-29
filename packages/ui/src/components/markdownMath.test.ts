import { readFileSync } from 'node:fs'
import { math } from '@streamdown/math'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { type PluggableList, unified } from 'unified'
import { describe, expect, it } from 'vitest'
import { httpsImagesRehypePlugins, rehypePlugins, remarkPlugins } from './MarkdownImpl'
import { processorFor } from './markdownCache'
import {
  hasMath,
  mightHaveMath,
  remarkMathPlugin,
  selectsMath,
  withMathSyntax,
} from './markdownMath'

// Whether the math plugin typesets anything in `text`, as the renderer runs it: the text drawn
// with its syntax and KaTeX after the rehype plugins, against the same without KaTeX.
const oracles = new Map<PluggableList, { katex: Oracle; none: Oracle }>()
type Oracle = ReturnType<typeof oracle>

const oracle = (rehype: PluggableList) =>
  unified()
    .use(remarkParse)
    .use([...remarkPlugins, math.remarkPlugin] as PluggableList)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehype)

function typesets(text: string, rehype: PluggableList): boolean {
  let pair = oracles.get(rehype)
  if (!pair) {
    pair = { katex: oracle([...rehype, math.rehypePlugin]), none: oracle(rehype) }
    oracles.set(rehype, pair)
  }
  const draw = (processor: Oracle) =>
    JSON.stringify(processor.runSync(processor.parse(text), text), (key, value) =>
      key === 'position' ? undefined : value,
    )
  return draw(pair.katex) !== draw(pair.none)
}

// Math and what only looks like it, in every place markdown can put it.
const CASES = [
  // Inline math takes two or more dollars on each side; one stays text.
  'Energy is $$E = mc^2$$.',
  'It costs $5 an hour, $10 for two.',
  'Prices $5 and $$10 total',
  'A $x$ single-dollar pair',
  '$$$x$$$ three on each side',
  '$$x$$$ unequal sides',
  '$x$$ unequal sides',
  '$$$$ four dollars',
  '$$ $$',
  '$$  x  $$',
  '$$x$$$$y$$',
  'a $$b',
  'a $$b\nc$$ d',
  'a $$b\n\nc$$ d',
  '$$a`b$$`',
  '`a $$b$$ c`',
  '``$$x$$``',
  '`$$`x$$',
  '\\$$x$$',
  '\\$\\$x\\$\\$',
  '\\\\$$x$$',
  '&#36;&#36;x&#36;&#36;',
  '\\$$$x$$',
  'echo $$ and kill $$',
  'PID=$$; echo "$${HOME}"',
  'Makefile: $$PATH and $$HOME',
  // Display math, its fences and what isn't one.
  '$$\nx^2\n$$',
  '$$\nx^2\n$$$',
  '$$$\nx^2\n$$',
  '$$\nx^2',
  '$$\n$$',
  '$$ meta\nx\n$$',
  '$$ me$ta\nx\n$$',
  '$$\nx\n$$ trailing',
  '   $$\n   x\n   $$',
  '    $$\n    x\n    $$',
  'text\n$$\nx\n$$',
  '> $$\n> x\n> $$',
  '> $$\nx\n$$',
  '- $$\n  x\n  $$',
  '- item\n\n  $$\n  x\n  $$',
  '1. $$x$$\n2. $$y$$',
  '- [x] $$x$$ done',
  '# $$x$$ heading',
  'Heading $$x$$\n===',
  '*$$x$$* **$$y$$** ~~$$z$$~~',
  'line  \n$$x$$',
  'a\r\n$$\r\nx\r\n$$\r\n',
  '\t$$x$$',
  // Tables.
  '| a | b |\n| --- | --- |\n| $$x$$ | $$y^2$$ |',
  '| $$x$$ |\n| --- |\n| 1 |',
  '| a |\n| --- |\n| $$|x|$$ |',
  '| a |\n| --- |\n| $$a\\|b$$ |',
  '| a | b |\n| --- | --- |\n| `$$x$$` | $5 |',
  // Code.
  '```\n$$x$$\n```',
  '```bash\necho $$\n```',
  '    $$x$$',
  '~~~\n$$x$$\n~~~',
  '```math\nx^2\n```',
  '~~~math\nx^2\n~~~',
  '````math\nx^2\n````',
  '```math meta\nx^2\n```',
  '``` math\nx^2\n```',
  '```\tmath\nx^2\n```',
  '```Math\nx^2\n```',
  '```maths\nx^2\n```',
  '```&#109;ath\nx^2\n```',
  '```m&#97;th\nx^2\n```',
  '```&#x6d;ath\nx^2\n```',
  '```\\math\nx^2\n```',
  '```math',
  '> ```math\n> x\n> ```',
  '- ```math\n  x\n  ```',
  'import math\nmath.sqrt(2)',
  '```python\nimport math\nprint(math.pi)\n```',
  // Raw HTML.
  'a <code class="language-math">x^2</code> b',
  '<code class=language-math>x</code>',
  '<code class="language-&#109;ath">x</code>',
  '<code class="language-m&#x61;th">x</code>',
  '<pre><code class="language-math">x</code></pre>',
  '<span class="math-inline">x</span>',
  '<div class="math-display">x</div>',
  '<code class="math-inline">x</code>',
  '<code class="language-Math">x</code>',
  '<textarea>\n\n$$x$$\n\n</textarea>',
  '<textarea>$$x$$</textarea>',
  '<script>$$x$$</script>',
  '<div>\n$$x$$\n</div>',
  '<div>\n\n$$x$$\n\n</div>',
  '<details><summary>Proof</summary>\n\n$$\nx\n$$\n\n</details>',
  '<!-- $$x$$ -->',
  '<kbd>$$x$$</kbd>',
  'a <br> $$x$$',
  '<a href="$$x$$">link</a>',
  '<span title="$$x$$">t</span>',
  'x < y and math',
  // Links, images, definitions and footnotes.
  '[$$x$$](https://example.com)',
  '[$$x$$](javascript:alert(1))',
  '[a](https://example.com/$$x$$)',
  '[a](https://example.com "$$x$$")',
  '<https://example.com/$$x$$>',
  'https://example.com/$$x$$',
  '![$$x$$](https://example.com/a.png)',
  '![a](https://example.com/a.png "$$x$$")',
  '[$$x$$][ref]\n\n[ref]: https://example.com',
  '[ref]: https://example.com "$$x$$"',
  'a[^1]\n\n[^1]: $$x$$',
  'a\n\n[^1]: $$x$$',
  'a[^1] b[^1]\n\n[^1]: $$x$$',
  'a[^1]\n\n[^1]: one\n[^1]: $$x$$',
  'a[^2]\n\n[^1]: $$x$$\n[^2]: two',
  '[^1]: ```math\n    x\n    ```\n\nsee[^1]',
  'a\n\n[^1]: ```math\n    x\n    ```',
  '[^$$x$$]',
  'a\n\n[^1]: <code class="language-math">x</code>',
  // Other delimiters other renderers read as math.
  '\\(x\\) and \\[y\\]',
  '\\[\nx\n\\]',
  '\\begin{equation} x \\end{equation}',
  // Mixed.
  'See $$x$$ and ```mermaid fences:\n\n```mermaid\ngraph TD; A-->B;\n```',
  'Plain prose about math and mathematics, no formulas.',
  '',
  ' ',
  '$',
  '$$',
  '$$$',
]

const MATH_REPLY = [
  '## Gradient descent',
  '',
  'Each step moves against the gradient, $$\\theta_{t+1} = \\theta_t - \\eta \\nabla L(\\theta_t)$$, where a rate of $0.01 is typical.',
  '',
  '$$',
  'L(\\theta) = \\frac{1}{n} \\sum_{i=1}^{n} (y_i - \\hat{y}_i)^2',
  '$$',
  '',
  '| Rate | Loss |',
  '| --- | --- |',
  '| $$10^{-2}$$ | 0.31 |',
  '| $$10^{-3}$$ | 0.27 |',
  '',
  '- Momentum adds $$\\beta v_{t-1}$$',
  '- Run `train.sh` and check `echo $$` for the PID',
  '',
  '```python',
  'import math',
  'lr = 1e-3  # $$ not math in code',
  '```',
].join('\n')

const PLAIN_REPLY = [
  'Here is the job, costing about $3/day:',
  '',
  '```bash',
  'echo "pid $$"',
  'kill -0 $$ || exit 1',
  '```',
  '',
  '<details><summary>Notes on the math</summary>',
  '',
  'Nothing to typeset here.',
  '',
  '</details>',
].join('\n')

const prefixes = (text: string) =>
  Array.from({ length: text.length + 1 }, (_, n) => text.slice(0, n))

// The repository's own markdown, whole and block by block.
const DOCS = [
  '../../README.md',
  '../../CHANGELOG.md',
  '../../CONTRIBUTING.md',
  '../../../../README.md',
  '../../../../CONTRIBUTING.md',
  '../../../../dev/README.md',
].flatMap((path) => {
  const text = readFileSync(new URL(path, import.meta.url), 'utf8')
  return [text, ...text.split(/\n\s*\n/)]
})

// Token soup: random runs of what markdown, math and HTML are made of.
const TOKENS = [
  '$',
  '$$',
  '$$$',
  '\\$',
  '\\',
  '`',
  '``',
  '```',
  '~~~',
  'math',
  'Math',
  '&#109;',
  '&#x6d;ath',
  'x',
  'a b',
  ' ',
  '\t',
  '\n',
  '\n\n',
  '    ',
  '> ',
  '- ',
  '1. ',
  '|',
  '| --- |',
  '[',
  ']',
  '(',
  ')',
  '[^1]',
  '[^1]: ',
  '*',
  '_',
  '~~',
  '<code class="language-math">',
  '<code class=language-&#109;ath>',
  '</code>',
  '<pre>',
  '<div>',
  '</div>',
  '<!--',
  '-->',
  '<span class="math-inline">',
  '<textarea>',
  '</textarea>',
  'https://example.com/',
  '!',
  '"',
  '#',
  '&',
  '#',
]

function soup(count: number): string[] {
  let seed = 7
  const random = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed % n
  }
  return Array.from({ length: count }, () =>
    Array.from({ length: 1 + random(16) }, () => TOKENS[random(TOKENS.length)]).join(''),
  )
}

const CORPUS = [...CASES, ...prefixes(MATH_REPLY), ...prefixes(PLAIN_REPLY), ...DOCS, ...soup(3000)]

describe('hasMath', () => {
  it('reads math with the math plugin’s own syntax and settings', () => {
    const text = 'Inline $$x^2$$, not $5 or $10, then:\n\n$$\nx^2\n$$'
    const parser = unified().use(remarkParse)
    expect(parser().use([remarkMathPlugin]).parse(text)).toEqual(
      parser().use([math.remarkPlugin]).parse(text),
    )
  })

  it('finds math in the hand-written cases where the math plugin typesets it', () => {
    const found = CASES.filter((text) => typesets(text, rehypePlugins))
    expect(found).toContain('Energy is $$E = mc^2$$.')
    expect(found).toContain('```&#109;ath\nx^2\n```')
    expect(found).toContain('<code class="language-&#109;ath">x</code>')
    expect(found).not.toContain('<textarea>\n\n$$x$$\n\n</textarea>')
    expect(found).not.toContain('a\n\n[^1]: $$x$$')
  })

  it.each([
    ['its rehype plugins', rehypePlugins],
    ['https images only', httpsImagesRehypePlugins],
  ])(
    'agrees with the math plugin on every text, with %s',
    (_, rehype) => {
      const processor = processorFor(withMathSyntax(remarkPlugins), rehype)
      const disagree = CORPUS.filter((text) => {
        const expected = typesets(text, rehype)
        const tree = processor.runSync(processor.parse(text), text)
        return (
          hasMath(text, processor) !== expected ||
          selectsMath(tree) !== expected ||
          (expected && !mightHaveMath(text))
        )
      })
      expect(disagree).toEqual([])
    },
    120_000,
  )
})
