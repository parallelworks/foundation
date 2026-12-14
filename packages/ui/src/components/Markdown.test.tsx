// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import { unified } from 'unified'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { observeResizes } from '../test/resize'
import Markdown from './Markdown'
import { withoutUnfinishedTable } from './MarkdownImpl'
import { loadKatex } from './markdownMath'

// jsdom lacks it; streamdown's mermaid block waits for it before drawing.
global.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return []
  }
} as unknown as typeof IntersectionObserver

// Each loads lazily on first render; loading them up front keeps a busy test run within its timeout.
beforeAll(async () => {
  await Promise.all([import('./MarkdownImpl'), import('@streamdown/mermaid'), loadKatex()])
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

  it('asks mermaid for the layout and look its diagrams have had, whichever mermaid the host resolves', async () => {
    const asked: unknown[] = []
    vi.doMock('@streamdown/mermaid', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@streamdown/mermaid')>()
      return {
        ...actual,
        createMermaidPlugin: (...args: Parameters<typeof actual.createMermaidPlugin>) => {
          const base = actual.createMermaidPlugin(...args)
          return {
            ...base,
            getMermaid: (config?: Parameters<typeof base.getMermaid>[0]) => {
              asked.push(config)
              return base.getMermaid(config)
            },
          }
        },
      }
    })
    // The block draws once it scrolls into view.
    const notInView = global.IntersectionObserver
    global.IntersectionObserver = class {
      callback: IntersectionObserverCallback
      constructor(callback: IntersectionObserverCallback) {
        this.callback = callback
      }
      observe(target: Element) {
        this.callback(
          [{ isIntersecting: true, intersectionRatio: 1, target } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver,
        )
      }
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return []
      }
    } as unknown as typeof IntersectionObserver
    try {
      const fresh = await freshMarkdown()
      render(<fresh.default>{chart}</fresh.default>)
      await waitFor(() => expect(asked).not.toHaveLength(0), { timeout: 30_000 })
      expect(asked[0]).toMatchObject({ layout: 'dagre', look: 'classic' })
    } finally {
      global.IntersectionObserver = notInView
      vi.doUnmock('@streamdown/mermaid')
    }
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
    const laidOut = observeResizes()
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
    // The block follows its end once the browser has laid it out.
    laidOut()
    expect(body()?.scrollTop).toBe(600)
    rerender(<Markdown isStreaming>{REPLY}</Markdown>)
    laidOut()
    expect(body()?.scrollTop).toBe(800)
    rerender(<Markdown isStreaming={false}>{REPLY}</Markdown>)
    laidOut()
    expect(block(container)).toBe(before)
    expect(body()?.scrollTop).toBe(800)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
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

describe('Markdown drawn again', () => {
  // The highlighter loads a language on the first fence it colors.
  beforeAll(async () => {
    const { container, unmount } = render(<Markdown>{'```go\nfunc warm() {}\n```'}</Markdown>)
    await waitFor(
      () => expect(container.querySelector('[data-code-block] span[style]')).not.toBeNull(),
      { timeout: 30_000 },
    )
    unmount()
  }, 60_000)

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // Every parse the renderer and the cache run goes through a unified processor.
  const parses = () => vi.spyOn(Object.getPrototypeOf(unified()), 'parse')

  const REPLY = [
    '## Results',
    '',
    '| Suite | Passed |',
    '| --- | --- |',
    '| unit | 120 |',
    '',
    '- **build** passed, see [the log](https://example.com/log)',
    '  - nested `step`',
    '',
    '```go',
    'func main() {}',
    '```',
    '',
    'Energy is $$E = mc^2$$. <kbd>Ctrl</kbd> 🚀',
  ].join('\n')

  const drawn = async (text: string) => {
    const view = render(<Markdown>{text}</Markdown>)
    await waitFor(() =>
      expect(view.container.querySelector('[data-code-block] span[style]')).not.toBeNull(),
    )
    // React's ids differ from one mount to the next.
    const html = view.container.innerHTML.replaceAll(/_r_[0-9a-z]+_/g, '_r_id_')
    view.unmount()
    return html
  }

  it('parses finished markdown once, whole, and draws it the same again without parsing it', async () => {
    const parse = parses()

    const first = await drawn(REPLY)
    expect(parse).toHaveBeenCalledTimes(1)
    const again = await drawn(REPLY)

    expect(parse).toHaveBeenCalledTimes(1)
    expect(again).toBe(first)
  })

  it('keeps none of a reply as it streams', async () => {
    const chunk = 'A reply still being written'
    const view = render(<Markdown isStreaming>{chunk}</Markdown>)
    await screen.findByText(chunk)
    view.rerender(<Markdown isStreaming>{`${chunk}, and more of it.`}</Markdown>)
    await screen.findByText(`${chunk}, and more of it.`)
    view.unmount()
    const parse = parses()

    render(<Markdown>{chunk}</Markdown>)

    await screen.findByText(chunk)
    expect(parse).toHaveBeenCalled()
  })

  it('parses markdown it has drawn before again when it is drawn with other plugins', async () => {
    const text = 'A diagram: ![plot](http://example.com/plot.png)'
    const view = render(<Markdown>{text}</Markdown>)
    await waitFor(() => expect(view.container.querySelector('img')).not.toBeNull())
    view.unmount()

    render(<Markdown httpsImagesOnly>{text}</Markdown>)

    await screen.findByText('[Image blocked: plot]')
  })

  it('parses markdown it has drawn before again when it is drawn with other components', async () => {
    const text = 'A paragraph drawn twice.'
    const view = render(<Markdown>{text}</Markdown>)
    await screen.findByText(text)
    view.unmount()

    const { container } = render(
      <Markdown components={{ p: ({ node: _node, ...props }) => <p data-own {...props} /> }}>
        {text}
      </Markdown>,
    )

    await waitFor(() => expect(container.querySelector('p[data-own]')).toHaveTextContent(text))
  })

  // The cache holds 200,000 characters of text.
  const LIMIT = 200_000
  const fence = (name: string) => `\n\n\`\`\`go\nfunc ${name}() {}\n\`\`\``
  const sized = (label: string, length: number) =>
    `${label.padEnd(length - fence(label).length, 'x')}${fence(label)}`

  it('parses again the markdown drawn longest ago once newer markdown fills the cache', async () => {
    const recent = sized('Drawn first, and again since', 60)
    const once = sized('Drawn once', 60)
    const newer = sized('Drawn last', LIMIT - recent.length - 10)
    await drawn(recent)
    await drawn(once)
    await drawn(recent)
    await drawn(newer)
    const parse = parses()

    await drawn(newer)
    await drawn(recent)
    expect(parse).not.toHaveBeenCalled()
    await drawn(once)
    expect(parse).toHaveBeenCalled()
  })

  it('parses markdown longer than the cache holds each time, and keeps what it held', async () => {
    const held = sized('Drawn before the long one', 60)
    const huge = sized('A long document', LIMIT + 10)
    await drawn(held)
    await drawn(huge)
    const parse = parses()

    await drawn(held)
    expect(parse).not.toHaveBeenCalled()
    await drawn(huge)
    expect(parse).toHaveBeenCalled()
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
