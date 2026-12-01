// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { code as highlighter } from '@streamdown/code'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useLayoutEffect, useRef, useState } from 'react'
import { CodeBlock } from './CodeBlock'
import Markdown from './Markdown'
import { UIProvider } from './Provider'

// Loading the highlighter and renderer once up front keeps a busy run within its timeout.
beforeAll(async () => {
  await Promise.all([import('./codeHighlight'), import('./MarkdownImpl')])
}, 60_000)

const YAML = 'jobs:\n  build:\n    steps:\n      - run: make\n'

const lines = (container: HTMLElement) => [...container.querySelectorAll('code > span')]

describe('CodeBlock', () => {
  it('names the language on its header and numbers several lines', () => {
    const { container } = render(<CodeBlock code={YAML} language="yaml" />)
    expect(screen.getByText('yaml')).toBeInTheDocument()
    // The final newline ends the last line rather than adding an empty one.
    expect(lines(container)).toHaveLength(4)
    expect(lines(container)[0]?.className).toContain('counter-increment')
    expect(container.querySelector('code')).toHaveStyle({ counterReset: 'line 0' })
  })

  it('leaves one line unnumbered unless asked, and starts where told', () => {
    const { container, rerender } = render(<CodeBlock code="make test" />)
    expect(lines(container)[0]?.className).not.toContain('counter-increment')
    rerender(<CodeBlock code={YAML} startLine={10} />)
    expect(container.querySelector('code')).toHaveStyle({ counterReset: 'line 9' })
    rerender(<CodeBlock code={YAML} lineNumbers={false} />)
    expect(lines(container)[0]?.className).not.toContain('counter-increment')
  })

  it('reaches past the page padding on a phone only with bleed', () => {
    const { container, rerender } = render(<CodeBlock code={YAML} language="yaml" />)
    const block = container.querySelector('[data-code-block]')
    expect(block).not.toHaveClass('max-sm:-mx-4')
    rerender(<CodeBlock code={YAML} language="yaml" bleed />)
    expect(block).toHaveClass('max-sm:-mx-4', 'max-sm:rounded-none')
  })

  it('takes a title of its own in place of the language', () => {
    render(<CodeBlock code={YAML} language="yaml" title="Resolved YAML" />)
    expect(screen.getByText('Resolved YAML')).toBeInTheDocument()
    expect(screen.queryByText('yaml')).toBeNull()
  })

  it('sets a title as the header title, and the language alone as a muted caption', () => {
    const { rerender } = render(<CodeBlock code={YAML} language="yaml" title="Resolved YAML" />)
    expect(screen.getByText('Resolved YAML')).toHaveClass(
      'text-[13px]',
      'font-medium',
      'text-(--theme-app)',
    )
    rerender(<CodeBlock code={YAML} language="yaml" />)
    const caption = screen.getByText('yaml')
    expect(caption).toHaveClass('text-xs', 'text-(--theme-muted-text-color)')
    expect(caption).not.toHaveClass('font-medium')
  })

  it('highlights in the theme code colors once the highlighter loads', async () => {
    const { container } = render(<CodeBlock code={YAML} language="yaml" />)
    await waitFor(() =>
      expect(container.querySelector('code span[style*="--theme-code-"]')).not.toBeNull(),
    )
    expect(container.querySelector('code')?.textContent).toBe(YAML.slice(0, -1).replace(/\n/g, ''))
  })

  it('copies the code and says so in the shared strings', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    render(
      <UIProvider strings={{ common: { copy: 'Kopieren', copied: 'Kopiert' } }}>
        <CodeBlock code={YAML} language="yaml" />
      </UIProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Kopieren' }))
    await screen.findByRole('button', { name: 'Kopiert' })
    expect(writeText).toHaveBeenCalledWith(YAML)
  })

  it('downloads only with a filename, under that name', () => {
    const { rerender } = render(<CodeBlock code={YAML} />)
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull()
    rerender(<CodeBlock code={YAML} filename="build.yaml" />)
    const created = vi.fn(() => 'blob:code')
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      expect(this.download).toBe('build.yaml')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Download' }))
    expect(click).toHaveBeenCalledOnce()
    expect(created).toHaveBeenCalledOnce()
    click.mockRestore()
  })

  it('puts the host controls on the header and can drop copy', () => {
    render(
      <CodeBlock code={YAML} copy={false} headerActions={<button type="button">Edit</button>} />,
    )
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull()
  })

  it('caps its height without fill, and fills its container with it', () => {
    const { container, rerender } = render(<CodeBlock code={YAML} maxHeight={240} />)
    const body = () => container.querySelector('[dir="ltr"]') as HTMLElement
    expect(body()).toHaveStyle({ maxHeight: '240px' })
    rerender(<CodeBlock code={YAML} maxHeight="20rem" fill />)
    expect(body().style.maxHeight).toBe('')
    expect(body()).toHaveClass('flex-1')
    expect(container.firstElementChild).toHaveClass('h-full')
  })

  it('shows the last lines that arrive as its code ends, unless the reader scrolled up', () => {
    // 20px a line, in a body 200px tall.
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return this.querySelectorAll('code > span').length * 20
    })
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(200)
    const code = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`).join('\n')
    const { container, rerender } = render(<CodeBlock code={code(30)} streaming />)
    const body = container.querySelector('[dir="ltr"]') as HTMLElement
    expect(body.scrollTop).toBe(600)
    rerender(<CodeBlock code={code(40)} />)
    expect(body.scrollTop).toBe(800)

    const read = render(<CodeBlock code={code(30)} streaming />)
    const reading = read.container.querySelector('[dir="ltr"]') as HTMLElement
    reading.scrollTop = 100
    fireEvent.scroll(reading)
    read.rerender(<CodeBlock code={code(40)} />)
    expect(reading.scrollTop).toBe(100)
    vi.restoreAllMocks()
  })

  it('breaks long lines only with wrap', () => {
    const { container, rerender } = render(<CodeBlock code="a very long line" />)
    const content = () => container.querySelector('code > span > span') as HTMLElement
    expect(content()).toHaveClass('whitespace-pre')
    rerender(<CodeBlock code="a very long line" wrap />)
    expect(content()).toHaveClass('whitespace-pre-wrap')
  })
})

const COLORED = 'span[style*="--theme-code-"]'
const isColored = (el: Element | null | undefined) => !!el?.querySelector(COLORED)

// Draws a block, reads its text and lets go of it in the same commit, as the
// message list does with the messages a search reads but doesn't show.
function ReadOnce({ code, onRead }: { code: string; onRead: (text: string) => void }) {
  const [reading, setReading] = useState(true)
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (reading) {
      onRead(ref.current?.textContent ?? '')
      setReading(false)
    }
  }, [reading, onRead])
  return <div ref={ref}>{reading && <CodeBlock code={code} language="yaml" />}</div>
}

describe('CodeBlock highlighting', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('never highlights a block let go of as soon as it is drawn, as a search reads one', async () => {
    const highlight = vi.spyOn(highlighter, 'highlight')
    const read = vi.fn()
    const { container } = render(
      <>
        <ReadOnce code={'read: once\n'} onRead={read} />
        <CodeBlock code={'kept: here\n'} language="yaml" />
      </>,
    )
    expect(read).toHaveBeenCalledWith(expect.stringContaining('read: once'))
    // Once the block that stays is colored, the one let go of would have been too.
    await waitFor(() => expect(isColored(container)).toBe(true))
    expect(highlight.mock.calls.map(([options]) => options.code)).toEqual(['kept: here'])
  })

  it('colors a streaming block as it grows, keeping the lines it already colored', async () => {
    const { container, rerender } = render(
      <CodeBlock code={'a: 1\nb: 2'} language="yaml" streaming />,
    )
    await waitFor(() => expect(isColored(lines(container)[1])).toBe(true))
    rerender(<CodeBlock code={'a: 1\nb: 2\nc: 3'} language="yaml" streaming />)
    expect(isColored(lines(container)[0])).toBe(true)
    expect(lines(container)[2]?.textContent).toBe('c: 3')
    expect(isColored(lines(container)[2])).toBe(false)
    await waitFor(() => expect(isColored(lines(container)[2])).toBe(true))
  })

  it('draws a comment in italics, as the code theme sets it, and the code around it upright', async () => {
    const { container } = render(<CodeBlock code={'const a = 1 // a note\n'} language="ts" />)
    const token = (text: string) =>
      [...container.querySelectorAll<HTMLElement>('code span[style]')].find((span) =>
        span.textContent?.includes(text),
      )
    await waitFor(() => expect(token('const')).toBeDefined())
    expect(token('a note')?.style.fontStyle).toBe('italic')
    expect(token('const')?.style.fontStyle).toBe('')
  })

  it('colors a block drawn again from the highlighting it already did', async () => {
    const code = 'cached: true\n'
    const first = render(<CodeBlock code={code} language="yaml" />)
    await waitFor(() => expect(isColored(first.container)).toBe(true))
    first.unmount()
    const highlight = vi.spyOn(highlighter, 'highlight')
    const { container } = render(<CodeBlock code={code} language="yaml" />)
    await waitFor(() => expect(isColored(container)).toBe(true))
    expect(highlight).toHaveBeenCalledOnce()
    expect(highlight.mock.results[0]?.value).not.toBeNull()
  })
})

describe('Markdown fenced code', () => {
  it('renders as a CodeBlock with the fence language, copy and download', async () => {
    const { container } = render(<Markdown>{'```yaml\njobs: {}\n```'}</Markdown>)
    await waitFor(() => expect(container.querySelector('[data-code-block]')).not.toBeNull())
    expect(screen.getByText('yaml')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument()
  })

  it('follows the code controls and the fence meta', async () => {
    const { container } = render(
      <Markdown controls={{ code: { copy: true, download: false } }}>
        {'```js startLine=7\nconst a = 1\nconst b = 2\n```'}
      </Markdown>,
    )
    await waitFor(() => expect(container.querySelector('[data-code-block]')).not.toBeNull())
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull()
    expect(container.querySelector('code[style]')).toHaveStyle({ counterReset: 'line 6' })
  })

  it('leaves inline code alone', async () => {
    const { container } = render(<Markdown>{'Run `make`.'}</Markdown>)
    await waitFor(() =>
      expect(container.querySelector('[data-streamdown="inline-code"]')).not.toBeNull(),
    )
    expect(container.querySelector('[data-code-block]')).toBeNull()
  })
})
