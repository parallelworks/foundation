// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import Markdown from './Markdown'
import { withoutUnfinishedTable } from './MarkdownImpl'

// jsdom lacks it; streamdown's mermaid block waits for it before drawing.
global.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return []
  }
} as unknown as typeof IntersectionObserver

// Both load lazily on first render; loading them up front keeps a busy test run within its timeout.
beforeAll(async () => {
  await Promise.all([import('./MarkdownImpl'), import('@streamdown/mermaid')])
}, 60_000)

afterEach(cleanup)

describe('Markdown mermaid', () => {
  const chart = '```mermaid\ngraph TD; A-->B;\n```'

  it('renders a mermaid fence as a diagram', async () => {
    const { container } = render(<Markdown>{chart}</Markdown>)
    await waitFor(() =>
      expect(container.querySelector('[data-streamdown="mermaid-block"]')).toBeInTheDocument(),
    )
  })

  it('keeps an existing code block mounted when a diagram arrives', async () => {
    const code = '```javascript\nconst value = 1\n```'
    const { container, rerender } = render(<Markdown>{code}</Markdown>)
    await waitFor(() => expect(container.querySelector('[data-code-block]')).not.toBeNull())
    const block = container.querySelector('[data-code-block]')

    rerender(<Markdown>{`${code}\n\n${chart}`}</Markdown>)
    await waitFor(() =>
      expect(container.querySelector('[data-streamdown="mermaid-block"]')).toBeInTheDocument(),
    )
    expect(container.querySelector('[data-code-block]')).toBe(block)
  })
})

// Fresh modules: this file has already loaded the renderer into the shared one.
async function freshMarkdown() {
  vi.resetModules()
  return await import('./Markdown')
}

describe('useMarkdownReady', () => {
  afterEach(() => {
    vi.doUnmock('./MarkdownImpl')
  })

  it('is ready on its first render once the renderer has loaded', async () => {
    const fresh = await freshMarkdown()
    await fresh.preloadMarkdown()

    const { result } = renderHook(() => fresh.useMarkdownReady(60_000))

    expect(result.current).toBe(true)
  })

  it('starts the load and waits for it', async () => {
    const fresh = await freshMarkdown()

    const { result } = renderHook(() => fresh.useMarkdownReady(60_000))

    expect(result.current).toBe(false)
    await waitFor(() => expect(result.current).toBe(true), { timeout: 30_000 })
  })

  it('stops waiting once waitMs passes on a load that stalls', async () => {
    vi.doMock('./MarkdownImpl', () => new Promise(() => {}))
    const fresh = await freshMarkdown()

    const { result } = renderHook(() => fresh.useMarkdownReady(50))

    expect(result.current).toBe(false)
    await waitFor(() => expect(result.current).toBe(true))
  })

  it('stops waiting as soon as the load fails', async () => {
    vi.doMock('./MarkdownImpl', () => {
      throw new Error('offline')
    })
    const fresh = await freshMarkdown()

    const { result } = renderHook(() => fresh.useMarkdownReady(60_000))

    await waitFor(() => expect(result.current).toBe(true))
  })
})

describe('Markdown once its renderer has loaded', () => {
  // A fresh module: one this file has already rendered resolves its lazy
  // renderer on its own, which would pass without the preload.
  it('renders as markdown from its first frame, not as plain text', async () => {
    const fresh = await freshMarkdown()
    await fresh.preloadMarkdown()

    const { container } = render(<fresh.default>{'**ready**'}</fresh.default>)

    expect(container).toHaveTextContent('ready')
    expect(container).not.toHaveTextContent('**')
  })
})

describe('Markdown renderer identity', () => {
  it('preserves code scrolling and link focus when controls change', async () => {
    const text = '[Documentation](https://example.com/docs)\n\n```javascript\nconst value = 1\n```'
    const { container, rerender } = render(<Markdown>{text}</Markdown>)
    const link = await screen.findByRole('link', { name: /Documentation/ })
    await waitFor(() => expect(container.querySelector('[data-code-block]')).not.toBeNull())
    const block = container.querySelector('[data-code-block]')!
    const scroll = block.querySelector('pre')!.parentElement!
    scroll.scrollTop = 120
    link.focus()

    rerender(<Markdown controls={false}>{text}</Markdown>)

    expect(container.querySelector('[data-code-block]')).toBe(block)
    expect(block.querySelector('pre')!.parentElement).toBe(scroll)
    expect(scroll.scrollTop).toBe(120)
    expect(screen.getByRole('link', { name: /Documentation/ })).toBe(link)
    expect(link).toHaveFocus()
  })
})

describe('Markdown as a reply finishes', () => {
  const CODE = Array.from({ length: 40 }, (_, i) => `step_${i}: run ${i} # note`).join('\n')
  const REPLY = `Here is the job:\n\n\`\`\`yaml\n${CODE}\n\`\`\`\n\nThat runs every step.`
  const block = (container: HTMLElement) => container.querySelector('[data-code-block]')
  const isColored = (el: Element | null) => !!el?.querySelector('span[style*="--theme-code-"]')

  // Streams the reply to its end, its code colored, and finishes it.
  async function finish() {
    const view = render(<Markdown isStreaming>{REPLY}</Markdown>)
    await waitFor(() => expect(isColored(block(view.container))).toBe(true))
    const before = block(view.container)
    const seen: boolean[] = []
    const observer = new MutationObserver(() => seen.push(isColored(block(view.container))))
    observer.observe(view.container, { subtree: true, childList: true, characterData: true })
    view.rerender(<Markdown isStreaming={false}>{REPLY}</Markdown>)
    const right = isColored(block(view.container))
    // Long enough for a block drawn again to be colored again from the cache.
    await new Promise((resolve) => setTimeout(resolve, 50))
    observer.disconnect()
    return { ...view, before, right, seen }
  }

  it('keeps each code block, the same element, as the reply finishes', async () => {
    const { container, before } = await finish()
    expect(container.querySelector('.markdown-streaming')).toBeNull()
    expect(block(container)).toBe(before)
  })

  it('never draws a finished block’s code plain as the reply finishes', async () => {
    const { container, right, seen } = await finish()
    expect(right).toBe(true)
    expect(seen).not.toContain(false)
    expect(isColored(block(container))).toBe(true)
  })

  it('keeps a block that followed its end at its end as the reply finishes', async () => {
    // 20px a line, in a body 200px tall.
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return this.querySelectorAll('code > span').length * 20
    })
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(200)
    // The code's first 30 lines; the chunk that closes it brings the other 10.
    const open = REPLY.slice(0, REPLY.indexOf('step_30'))
    const { container, rerender } = render(<Markdown isStreaming>{open}</Markdown>)
    await waitFor(() => expect(block(container)).not.toBeNull())
    const before = block(container)
    const body = () => block(container)?.querySelector<HTMLElement>('[dir="ltr"]')
    await waitFor(() => expect(body()?.scrollTop).toBe(600))
    rerender(<Markdown isStreaming>{REPLY}</Markdown>)
    expect(body()?.scrollTop).toBe(800)
    rerender(<Markdown isStreaming={false}>{REPLY}</Markdown>)
    expect(block(container)).toBe(before)
    expect(body()?.scrollTop).toBe(800)
    vi.restoreAllMocks()
  })

  it('streams text that started out finished as a reply streams, its syntax closed', async () => {
    const text = 'Run it **now and'
    const { container, rerender } = render(<Markdown>{'Run it'}</Markdown>)
    await waitFor(() => expect(container.textContent).toContain('Run it'))
    rerender(<Markdown isStreaming>{text}</Markdown>)
    await waitFor(() =>
      expect(container.querySelector('[data-streamdown="strong"]')).not.toBeNull(),
    )
  })

  it('shows a finished reply as written, leaving syntax it never closed open', async () => {
    const text = 'Run it **now and'
    const bold = (container: HTMLElement) => container.querySelector('[data-streamdown="strong"]')
    const { container, rerender } = render(<Markdown isStreaming>{text}</Markdown>)
    await waitFor(() => expect(bold(container)).not.toBeNull())
    rerender(<Markdown isStreaming={false}>{text}</Markdown>)
    await waitFor(() => expect(bold(container)).toBeNull())
    expect(container.textContent).toContain(text)
  })
})

describe('Markdown code line numbers', () => {
  it.each([
    ['', 1],
    ['startLine=0', 1],
    ['startLine=7', 7],
    ['startLine=invalid', 1],
  ] as const)('starts a fence with metadata %j at line %i', async (metadata, first) => {
    const { container } = render(
      <Markdown>{`\`\`\`javascript ${metadata}\nconst value = 1\nconst next = 2\n\`\`\``}</Markdown>,
    )
    await waitFor(() => expect(container.querySelector('[data-code-block] code')).not.toBeNull())
    expect(container.querySelector('[data-code-block] code')).toHaveStyle({
      counterReset: `line ${first - 1}`,
    })
  })
})

describe('Markdown httpsImagesOnly', () => {
  const images =
    '![https](https://example.com/a.png) ![http](http://example.com/b.png) ![root](/c.png) ![dot](./d.png)'
  const sources = (container: HTMLElement) =>
    [...container.querySelectorAll('img')].map((img) => img.getAttribute('src'))

  it('shows only images at an absolute https URL', async () => {
    const { container } = render(<Markdown httpsImagesOnly>{images}</Markdown>)
    await screen.findByText('[Image blocked: http]')
    expect(screen.getByText('[Image blocked: root]')).toBeInTheDocument()
    expect(screen.getByText('[Image blocked: dot]')).toBeInTheDocument()
    expect(sources(container)).toEqual(['https://example.com/a.png'])
  })

  it('leaves images alone by default', async () => {
    const { container } = render(<Markdown>{images}</Markdown>)
    await waitFor(() => expect(sources(container)).toContain('http://example.com/b.png'))
    expect(sources(container)).toContain('/c.png')
  })

  it('drops a picture source that is not https', async () => {
    const picture =
      '<picture><source srcset="http://example.com/x.png 2x"><img src="https://example.com/y.png" alt="y"></picture>'
    const { container } = render(<Markdown httpsImagesOnly>{picture}</Markdown>)
    await waitFor(() => expect(container.querySelector('picture source')).toBeInTheDocument())
    expect(container.querySelector('picture source')).not.toHaveAttribute('srcset')
  })

  it('checks every candidate of a srcset, on a picture source and on an image', async () => {
    const markup = [
      '<picture><source srcset="https://example.com/a.png 1x, /api/me 2x"><img src="https://example.com/y.png" alt="y"></picture>',
      '<picture><source srcset="https://example.com/a.png 1x, https://example.com/b.png 2x"><img src="https://example.com/z.png" alt="z"></picture>',
      '<img src="https://example.com/w.png" srcset="https://example.com/w.png 1x, http://example.com/w2.png 2x" alt="w">',
    ].join('\n\n')
    const { container } = render(<Markdown httpsImagesOnly>{markup}</Markdown>)
    await waitFor(() => expect(container.querySelectorAll('picture source')).toHaveLength(2))
    const [unsafe, safe] = container.querySelectorAll('picture source')
    expect(unsafe).not.toHaveAttribute('srcset')
    expect(safe).toHaveAttribute(
      'srcset',
      'https://example.com/a.png 1x, https://example.com/b.png 2x',
    )
    expect(container.querySelector('img[alt="w"]')).not.toHaveAttribute('srcset')
  })
})

describe('Markdown details', () => {
  it('renders a collapsible section with markdown inside it', async () => {
    const { container } = render(
      <Markdown>
        {'<details><summary>Failures</summary>\n\n**test_a** failed\n\n</details>'}
      </Markdown>,
    )
    await waitFor(() =>
      expect(container.querySelector('details > summary')).toHaveTextContent('Failures'),
    )
    expect(container.querySelector('details')).toHaveTextContent('test_a failed')
  })
})

describe('Markdown compact', () => {
  it('takes the compact type only when asked', async () => {
    const { container, rerender } = render(<Markdown compact>{'## Results'}</Markdown>)
    await screen.findByRole('heading', { name: 'Results' })
    expect(container.querySelector('.markdown')).toHaveClass('markdown-compact')
    rerender(<Markdown>{'## Results'}</Markdown>)
    expect(container.querySelector('.markdown')).not.toHaveClass('markdown-compact')
  })
})

describe('Markdown tildes', () => {
  it('leaves single tildes as text and strikes double ones', async () => {
    const { container } = render(
      <Markdown>
        {'Test clusters (~$1.50/day each), plus snapshots (~$0.40/day). ~~Gone~~ for good.'}
      </Markdown>,
    )
    await screen.findByText('Gone')
    expect(container.querySelectorAll('del')).toHaveLength(1)
    expect(container.querySelector('del')).toHaveTextContent('Gone')
    expect(container).toHaveTextContent(
      'Test clusters (~$1.50/day each), plus snapshots (~$0.40/day).',
    )
  })
})

describe('Markdown math as models write it', () => {
  const annotations = (container: HTMLElement) =>
    [...container.querySelectorAll('.katex-mathml annotation')].map((a) => a.textContent)

  it('typesets \\( \\), \\[ \\] and single-dollar math', async () => {
    const { container } = render(
      <Markdown>
        {[
          String.raw`Inline \(a^2+b^2=c^2\) and $e^{i\pi}+1=0$.`,
          '',
          String.raw`\[`,
          String.raw`\begin{aligned} x &= 1 \\ y &= 2 \end{aligned}`,
          String.raw`\]`,
        ].join('\n')}
      </Markdown>,
    )
    await waitFor(() => expect(container.querySelector('.katex-display')).not.toBeNull())
    expect(annotations(container)).toEqual([
      'a^2+b^2=c^2',
      String.raw`e^{i\pi}+1=0`,
      String.raw`\begin{aligned} x &= 1 \\ y &= 2 \end{aligned}`,
    ])
    expect(container.querySelectorAll('.katex-display')).toHaveLength(1)
  })

  it('leaves prices, shell variables and code as written', async () => {
    const { container } = render(
      <Markdown>
        {[
          'A coffee costs $5 and a sandwich $10; see $HOME/$USER and $(date).',
          '',
          'Code `\\(x\\)` and `$y$`.',
          '',
          '```python',
          'print("\\(x\\) costs $5", r"$y$")',
          '```',
        ].join('\n')}
      </Markdown>,
    )
    await waitFor(() => expect(container.querySelector('[data-code-block]')).not.toBeNull())
    expect(container.querySelector('.katex')).toBeNull()
    expect(container).toHaveTextContent(
      'A coffee costs $5 and a sandwich $10; see $HOME/$USER and $(date).',
    )
    expect([...container.querySelectorAll('code')].map((c) => c.textContent)).toEqual(
      expect.arrayContaining(['\\(x\\)', '$y$']),
    )
    expect(container.querySelector('[data-code-block]')).toHaveTextContent(
      'print("\\(x\\) costs $5", r"$y$")',
    )
  })

  it('shows a formula KaTeX cannot read as its source', async () => {
    const { container } = render(<Markdown>{String.raw`Broken: \(\frac{1}{\) here.`}</Markdown>)
    await waitFor(() => expect(container.querySelector('.katex-error')).not.toBeNull())
    expect(container.querySelector('.katex-error')).toHaveTextContent(String.raw`\frac{1}{`)
  })

  it('typesets a formula as it arrives', async () => {
    const { container, rerender } = render(
      <Markdown isStreaming>{String.raw`The area is \(\pi r`}</Markdown>,
    )
    await screen.findByText(/The area is/)
    expect(container.querySelector('.katex')).toBeNull()
    rerender(<Markdown isStreaming>{String.raw`The area is \(\pi r^2\) for a circle.`}</Markdown>)
    await waitFor(() => expect(annotations(container)).toEqual([String.raw`\pi r^2`]))
  })
})

describe('withoutUnfinishedTable', () => {
  it('holds back a table until its delimiter row arrives', () => {
    expect(withoutUnfinishedTable('Spend:\n\n| Allocation | Spen')).toBe('Spend:\n')
    expect(withoutUnfinishedTable('Spend:\n\n| Allocation | Spend |\n| --')).toBe('Spend:\n')
  })

  it('shows a table once its delimiter row is in', () => {
    const text = 'Spend:\n\n| Allocation | Spend |\n| --- | --- |\n| AWS | $1'
    expect(withoutUnfinishedTable(text)).toBe(text)
  })

  it('leaves pipes inside an open code block alone', () => {
    const text = '```sh\nls | grep x'
    expect(withoutUnfinishedTable(text)).toBe(text)
  })

  it('leaves text without a trailing table alone', () => {
    expect(withoutUnfinishedTable('a | b in a sentence')).toBe('a | b in a sentence')
  })
})
