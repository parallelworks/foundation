// @vitest-environment jsdom
// Opening a page of code blocks: they are colored a slice of time at a time, those in view first,
// then the rest, nearest first.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, render } from '@testing-library/react'
import { CodeBlock } from './CodeBlock'
import { CodeTokenizer, load } from './codeHighlight'

const COLORED = 'span[style*="--theme-code-"]'

// jsdom lays nothing out: each block's box is 100px tall, at the top its wrapper names, in a
// viewport 768px tall. `measure` stands for the layout a measure can cost.
function placeBlocks(measure?: () => void) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    measure?.()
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

// The page's turns, as timeouts the test runs: postTask is how they're taken where there is one.
function fakeTurns() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.stubGlobal('scheduler', {
    postTask: (callback: () => void) =>
      new Promise((resolve) => setTimeout(() => resolve(callback()), 0)),
  })
}

// A real turn of the event loop, which fake timeouts don't hold.
const realTurn = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => {
      port1.close()
      resolve()
    }
    port2.postMessage(null)
  })

afterEach(() => {
  // A turn still queued holds back every turn after it, so it runs once its blocks have gone.
  cleanup()
  if (vi.isFakeTimers()) {
    vi.runOnlyPendingTimers()
  }
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('coloring the blocks of a page as it opens', () => {
  it('colors those in view as the grammar is ready, and the rest after, nearest first', async () => {
    placeBlocks()
    slowClock()
    fakeTurns()
    const { container } = render(
      <Page tops={{ far: 5000, top: 0, hidden: 'hidden', near: 900, middle: 400 }} />,
    )
    expect(colored(container)).toEqual([])

    // Not in the turn that loaded the grammar: the page takes its turn between the two. The blocks
    // ask for it once their highlighter has loaded, as a page's do; a grammar the test loaded
    // first would be ready when the highlighter arrives, and the blocks in view colored then.
    const asked = Date.now() + 30_000
    while (vi.getTimerCount() === 0 && Date.now() < asked) {
      await act(realTurn)
    }
    expect(colored(container)).toEqual([])

    // Then one a turn, as each takes longer than a turn's slice of time: those in view first.
    act(() => vi.runOnlyPendingTimers())
    expect(colored(container)).toEqual(['top'])
    act(() => vi.runOnlyPendingTimers())
    expect(colored(container)).toEqual(['top', 'middle'])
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
    fakeTurns()
    const { container } = render(<Page tops={{ later: 200, below: 3000 }} />)
    await act(async () => {})
    expect(colored(container)).toEqual(['later'])
    act(() => vi.runOnlyPendingTimers())
    expect(colored(container)).toEqual(['later', 'below'])
  })

  it('colors a long block a few lines a turn, and it reads as the whole block does', async () => {
    placeBlocks()
    await load('yaml')
    const code = Array.from(
      { length: 600 },
      (_, i) => `step_${i}:\n  run: "make ${i}" # note\n  env: |\n    A=${i}\n`,
    ).join('')
    const whole = new CodeTokenizer().tokenize(code.slice(0, -1), 'yaml')
    slowClock()
    const tokenize = vi.mocked(CodeTokenizer.prototype.tokenize)
    fakeTurns()
    const { container } = render(
      <div data-top={0}>
        <CodeBlock code={code} language="yaml" />
      </div>,
    )
    await act(async () => {})
    const readers = new Set(tokenize.mock.contexts)
    let turns = 0
    while (!container.querySelector(COLORED) && turns < 1000) {
      tokenize.mockClear()
      act(() => vi.runOnlyPendingTimers())
      turns++
      // Each read takes longer than a slice, so each turn reads once.
      expect(tokenize).toHaveBeenCalledTimes(1)
      for (const reader of tokenize.mock.contexts) {
        readers.add(reader)
      }
    }
    expect(container.querySelector(COLORED)).not.toBeNull()
    // One tokenizer reads it all, so no step reads again what one before it read.
    expect(readers.size).toBe(1)
    // A few lines a step, and a step a turn: the block takes many turns, and none reads it all.
    expect(turns).toBeGreaterThan(10)
    const shown = [...container.querySelectorAll('code > span > span')].map((row) =>
      [...row.children].map((token) => [token.textContent, (token as HTMLElement).style.color]),
    )
    expect(shown).toEqual(
      whole?.map((row) => row.map((token) => [token.content, token.color ?? ''])),
    )
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reads only what a slice allows each turn while each read is quick', async () => {
    placeBlocks()
    await load('yaml')
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const tokenize = CodeTokenizer.prototype.tokenize
    const reads = vi.spyOn(CodeTokenizer.prototype, 'tokenize').mockImplementation(function (
      this: CodeTokenizer,
      source,
      language,
    ) {
      now += 1
      return tokenize.call(this, source, language)
    })
    fakeTurns()
    const code = Array.from({ length: 2000 }, (_, i) => `key_${i}: value ${i}\n`).join('')
    const { container } = render(
      <div data-top={0}>
        <CodeBlock code={code} language="yaml" />
      </div>,
    )
    await act(async () => {})
    reads.mockClear()
    act(() => vi.runOnlyPendingTimers())
    // A 4ms slice of 1ms reads.
    expect(reads).toHaveBeenCalledTimes(4)
    expect(container.querySelector(COLORED)).toBeNull()
    act(() => vi.runAllTimers())
    expect(container.querySelector(COLORED)).not.toBeNull()
  })

  it('colors first the blocks the reader scrolled to while they waited', async () => {
    placeBlocks()
    await load('yaml')
    slowClock()
    fakeTurns()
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

  it('colors a block a turn however long measuring the page takes', async () => {
    await load('yaml')
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    // Each measure lays the page out for longer than a slice.
    placeBlocks(() => {
      now += 5
    })
    fakeTurns()
    const { container } = render(<Page tops={{ measured: 200, after: 3000 }} />)
    await act(async () => {})
    expect(colored(container)).toEqual(['measured'])
    act(() => vi.runOnlyPendingTimers())
    expect(colored(container)).toEqual(['measured', 'after'])
  })

  it('takes its turns without a timeout where there is no postTask', async () => {
    placeBlocks()
    await load('yaml')
    // Timeouts never run here, so a turn taken in one would never come.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { container } = render(<Page tops={{ shown: 200, scrolled: 3000 }} />)
    for (let i = 0; i < 20 && colored(container).length < 2; i++) {
      await act(realTurn)
    }
    expect(colored(container)).toEqual(['shown', 'scrolled'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('colors a block whose code another block has colored since without reading it', async () => {
    placeBlocks()
    await load('yaml')
    const code = Array.from({ length: 300 }, (_, i) => `job_${i}:\n  run: "test ${i}"\n`).join('')
    slowClock()
    const tokenize = vi.mocked(CodeTokenizer.prototype.tokenize)
    fakeTurns()
    const { container } = render(
      <>
        <div data-top={0}>
          <CodeBlock code={code} language="yaml" />
        </div>
        <div data-top={3000}>
          <CodeBlock code={code} language="yaml" />
        </div>
      </>,
    )
    await act(async () => {})
    const [first, second] = container.querySelectorAll('[data-top]')
    for (let turns = 0; !first?.querySelector(COLORED) && turns < 1000; turns++) {
      act(() => vi.runOnlyPendingTimers())
    }
    expect(second?.querySelector(COLORED)).toBeNull()
    tokenize.mockClear()
    act(() => vi.runOnlyPendingTimers())
    expect(second?.querySelector(COLORED)).not.toBeNull()
    expect(tokenize).not.toHaveBeenCalled()
  })

  it('reads code with no grammar in one step', async () => {
    placeBlocks()
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const tokenize = CodeTokenizer.prototype.tokenize
    const reads = vi.spyOn(CodeTokenizer.prototype, 'tokenize').mockImplementation(function (
      this: CodeTokenizer,
      source,
      language,
    ) {
      now += 1
      return tokenize.call(this, source, language)
    })
    fakeTurns()
    const code = Array.from({ length: 2000 }, (_, i) => `line ${i} of the build log\n`).join('')
    const { container } = render(
      <div data-top={0}>
        <CodeBlock code={code} />
      </div>,
    )
    await act(async () => {})
    expect(reads).toHaveBeenCalledTimes(1)
    expect(container.querySelector('code > span > span > span')).not.toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })
})
