// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, configure, render, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { unified } from 'unified'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

// Every test takes fresh modules, so KaTeX starts out unloaded and the parse cache empty, and
// sees KaTeX's chunk load as `markdownKatex` loads: counted, held back or failing. Its stylesheet
// is counted as it loads.
let imports = 0
let styles = 0
let gate: Promise<void> = Promise.resolve()
let fail = false

async function katexChunk(importOriginal: () => Promise<unknown>) {
  imports++
  await gate
  if (fail) {
    throw new Error('offline')
  }
  return await importOriginal()
}

// A busy run draws slowly: the renderer loads once up front, and every wait gets the time it needs.
configure({ asyncUtilTimeout: 10_000 })
beforeAll(async () => {
  await import('./MarkdownImpl')
}, 60_000)

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  gate = Promise.resolve()
  fail = false
})

async function fresh() {
  vi.resetModules()
  vi.doMock('./markdownKatex', katexChunk)
  vi.doMock('katex/dist/katex.min.css', () => {
    styles++
    return {}
  })
  imports = 0
  styles = 0
  const markdown = await import('./Markdown')
  await markdown.preloadMarkdown()
  return markdown.default
}

/** Holds KaTeX's chunk back until `open` is called. */
function holdKatex() {
  let open = () => {}
  gate = new Promise((resolve) => {
    open = resolve
  })
  return () => open()
}

// Long enough for a load started as the markdown drew to have reached KaTeX's chunk.
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 300)))
const typeset = (container: HTMLElement) => container.querySelectorAll('.katex')

/** The markup once its code is colored, but for React's ids, which differ from mount to mount. */
async function drawn(container: HTMLElement) {
  await waitFor(() =>
    expect(container.querySelector('[data-code-block] span[style]')).not.toBeNull(),
  )
  return container.innerHTML.replaceAll(/_r_[0-9a-z]+_/g, '_r_id_')
}

const INLINE = 'Energy is $$E = mc^2$$, as written.'

const NO_MATH = [
  'A price of $5, and `echo $$` in a span.',
  '```bash\nkill -0 $$\n```',
  '<textarea>$$x$$</textarea>',
  'Notes on math.\n\n[^1]: $$x$$',
].join('\n\n')

describe('Markdown math', { timeout: 30_000 }, () => {
  it('loads no KaTeX nor its stylesheet for markdown without math, finished or streaming', async () => {
    const Markdown = await fresh()
    const finished = render(<Markdown>{NO_MATH}</Markdown>)
    const streaming = render(<Markdown isStreaming>{NO_MATH}</Markdown>)
    await waitFor(() => expect(finished.container).toHaveTextContent('Notes on math.'))
    await waitFor(() => expect(streaming.container).toHaveTextContent('Notes on math.'))
    await settle()

    expect(imports).toBe(0)
    expect(styles).toBe(0)
  })

  it('loads KaTeX and its stylesheet once for all the math that appears', async () => {
    const Markdown = await fresh()
    const views = [
      render(<Markdown>{INLINE}</Markdown>),
      render(<Markdown isStreaming>{'Then $$a^2 + b^2 = c^2$$'}</Markdown>),
      render(<Markdown>{'$$\n\\int_0^1 x\\,dx\n$$'}</Markdown>),
    ]
    for (const { container } of views) {
      await waitFor(() => expect(typeset(container)).not.toHaveLength(0))
    }

    expect(imports).toBe(1)
    expect(styles).toBe(1)
  })

  it.each([
    ['finished', false],
    ['streaming', true],
  ])('shows %s math as its text, then typesets it in place', async (_, isStreaming) => {
    const open = holdKatex()
    const Markdown = await fresh()
    const { container } = render(<Markdown isStreaming={isStreaming}>{INLINE}</Markdown>)
    await waitFor(() => expect(container).toHaveTextContent('Energy is $$E = mc^2$$, as written.'))
    const paragraph = container.querySelector('p')
    expect(typeset(container)).toHaveLength(0)

    open()

    await waitFor(() => expect(typeset(container)).toHaveLength(1))
    expect(container.querySelector('p')).toBe(paragraph)
    expect(paragraph).not.toHaveTextContent('$$')
    expect(paragraph).toHaveTextContent(/^Energy is .+, as written\.$/)
  })

  it('leaves the rest of a finished reply as it was as its math typesets', async () => {
    const open = holdKatex()
    const Markdown = await fresh()
    const { container } = render(<Markdown>{`${INLINE}\n\n${NO_MATH}`}</Markdown>)
    await drawn(container)
    const block = container.querySelector('[data-code-block]')
    const changed: MutationRecord[] = []
    const observer = new MutationObserver((records) => changed.push(...records))
    observer.observe(block as Node, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    })

    open()

    await waitFor(() => expect(typeset(container)).toHaveLength(1))
    await settle()
    observer.disconnect()
    expect(container.querySelector('[data-code-block]')).toBe(block)
    expect(changed).toEqual([])
  })

  it('keeps a reply streaming into math, drawing again only the block that has it', async () => {
    const open = holdKatex()
    const Markdown = await fresh()
    const renders = new Map<string, number>()
    const components = {
      p: ({ node: _node, ...props }: ComponentProps<'p'> & { node?: unknown }) => {
        const text = String(props.children).slice(0, 12)
        renders.set(text, (renders.get(text) ?? 0) + 1)
        return <p {...props} />
      },
    }
    const reply = (text: string) => (
      <Markdown isStreaming components={components}>
        {text}
      </Markdown>
    )
    const intro = 'An intro that comes first.'
    const { container, rerender } = render(reply(intro))
    await waitFor(() => expect(container).toHaveTextContent(intro))
    const chunks = [`${intro}\n\nThe area is $$\\pi`, `${intro}\n\nThe area is $$\\pi r^2$$ for`]
    for (const chunk of chunks) {
      rerender(reply(chunk))
      await waitFor(() => expect(container).toHaveTextContent(chunk.slice(intro.length + 2)))
    }
    expect(typeset(container)).toHaveLength(0)
    const before = renders.get(intro.slice(0, 12))

    open()

    await waitFor(() => expect(typeset(container)).toHaveLength(1))
    expect(renders.get(intro.slice(0, 12))).toBe(before)
    const last = `${chunks[1]} a circle of radius $$r$$.`
    rerender(reply(last))
    await waitFor(() => expect(typeset(container)).toHaveLength(2))
    expect(container).toHaveTextContent('for a circle of radius')
    rerender(
      <Markdown isStreaming={false} components={components}>
        {last}
      </Markdown>,
    )
    await waitFor(() => expect(container.querySelector('.markdown-streaming')).toBeNull())
    expect(typeset(container)).toHaveLength(2)
    expect(renders.get(intro.slice(0, 12))).toBe(before)
  })

  it('never draws math it kept as text again as text once KaTeX has loaded', async () => {
    const open = holdKatex()
    const Markdown = await fresh()
    const first = render(<Markdown>{INLINE}</Markdown>)
    await waitFor(() => expect(first.container).toHaveTextContent('$$E = mc^2$$'))
    first.unmount()
    open()
    const other = render(<Markdown>{'Then $$x$$.'}</Markdown>)
    await waitFor(() => expect(typeset(other.container)).toHaveLength(1))

    const { container } = render(<Markdown>{INLINE}</Markdown>)

    expect(typeset(container)).toHaveLength(1)
    expect(container).not.toHaveTextContent('$$')
  })

  it('keeps markdown without math drawn as it was, without parsing it again, once KaTeX loads', async () => {
    const Markdown = await fresh()
    const first = render(<Markdown>{NO_MATH}</Markdown>)
    const html = await drawn(first.container)
    first.unmount()
    const math = render(<Markdown>{INLINE}</Markdown>)
    await waitFor(() => expect(typeset(math.container)).toHaveLength(1))
    const parse = vi.spyOn(Object.getPrototypeOf(unified()), 'parse')

    const { container } = render(<Markdown>{NO_MATH}</Markdown>)

    expect(parse).not.toHaveBeenCalled()
    expect(await drawn(container)).toBe(html)
  })

  it('leaves math as its text when KaTeX fails to load, and tries again for the next', async () => {
    fail = true
    const Markdown = await fresh()
    const { container } = render(<Markdown>{INLINE}</Markdown>)
    await waitFor(() => expect(imports).toBe(1))
    await settle()
    expect(container).toHaveTextContent('Energy is $$E = mc^2$$, as written.')
    expect(typeset(container)).toHaveLength(0)

    fail = false
    const next = render(<Markdown>{'Then $$x$$.'}</Markdown>)

    await waitFor(() => expect(typeset(next.container)).toHaveLength(1))
    expect(imports).toBe(2)
    await waitFor(() => expect(typeset(container)).toHaveLength(1))
  })
})
