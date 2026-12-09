// @vitest-environment jsdom
// Opening a page of code blocks: those in view are colored as soon as the highlighter is ready, the
// rest after, a few at a time, nearest first.
import '@testing-library/jest-dom/vitest'
import { act, render } from '@testing-library/react'
import { CodeBlock } from './CodeBlock'
import { CodeTokenizer, load } from './codeHighlight'

const COLORED = 'span[style*="--theme-code-"]'

// jsdom lays nothing out: each block's box is 100px tall, at the top its wrapper names, in a
// viewport 768px tall.
function placeBlocks() {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const at = this.closest('[data-top]')?.getAttribute('data-top')
    const top = at === 'hidden' || at === undefined || at === null ? 0 : Number(at)
    const height = at === 'hidden' || at === undefined || at === null ? 0 : 100
    return DOMRect.fromRect({ x: 0, y: top, width: height ? 600 : 0, height })
  })
}

// Each block's code names it, so the order they're tokenized in reads as their names.
function Page({ tops }: { tops: Record<string, number | 'hidden'> }) {
  return (
    <>
      {Object.entries(tops).map(([name, top]) => (
        <div key={name} data-top={top}>
          <CodeBlock code={`${name}: true\n`} language="yaml" />
        </div>
      ))}
    </>
  )
}

const colored = (container: HTMLElement) =>
  [...container.querySelectorAll('[data-top]')]
    .filter((block) => block.querySelector(COLORED))
    .map((block) => block.querySelector('code')?.textContent?.split(':')[0])

// Each block takes 5ms of the clock to tokenize.
function slowClock() {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const tokenize = CodeTokenizer.prototype.tokenize
  vi.spyOn(CodeTokenizer.prototype, 'tokenize').mockImplementation(function (
    this: CodeTokenizer,
    source,
    language,
  ) {
    now += 5
    return tokenize.call(this, source, language)
  })
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('coloring the blocks of a page as it opens', () => {
  it('colors those in view as the grammar is ready, and the rest after, nearest first', async () => {
    placeBlocks()
    slowClock()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { container } = render(
      <Page tops={{ far: 5000, top: 0, hidden: 'hidden', near: 900, middle: 400 }} />,
    )
    expect(colored(container)).toEqual([])

    // As soon as the grammar has loaded, with no turn of the page's own in between.
    await act(() => load('yaml'))
    await act(async () => {})
    expect(colored(container)).toEqual(['top', 'middle'])

    // Then one a turn, as each takes longer than a turn's slice of time.
    act(() => vi.runOnlyPendingTimers())
    expect(colored(container)).toEqual(['top', 'near', 'middle'])
    act(() => vi.runOnlyPendingTimers())
    expect(colored(container)).toEqual(['far', 'top', 'near', 'middle'])
    act(() => vi.runOnlyPendingTimers())
    expect(colored(container)).toEqual(['far', 'top', 'hidden', 'near', 'middle'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('colors a block drawn in view once the grammar is ready before the page takes a turn', async () => {
    placeBlocks()
    await load('yaml')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { container } = render(<Page tops={{ later: 200, below: 3000 }} />)
    await act(async () => {})
    expect(colored(container)).toEqual(['later'])
    act(() => vi.runOnlyPendingTimers())
    expect(colored(container)).toEqual(['later', 'below'])
  })

  it('colors first the blocks the reader scrolled to while they waited', async () => {
    placeBlocks()
    await load('yaml')
    slowClock()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { container, rerender } = render(<Page tops={{ a: 1000, b: 2000, c: 3000, d: 4000 }} />)
    await act(async () => {})
    expect(colored(container)).toEqual([])
    // The reader scrolls down to the last of them before the first turn.
    rerender(<Page tops={{ a: -2000, b: -1000, c: 0, d: 1000 }} />)
    act(() => vi.runOnlyPendingTimers())
    expect(colored(container)).toEqual(['c'])
    // And back up to the first between two turns.
    rerender(<Page tops={{ a: 0, b: 1000, c: 2000, d: 3000 }} />)
    act(() => vi.runOnlyPendingTimers())
    expect(colored(container)).toEqual(['a', 'c'])
  })
})
