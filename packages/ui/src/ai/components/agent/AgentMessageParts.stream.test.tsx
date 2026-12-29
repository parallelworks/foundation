// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { Profiler } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Disclosure } from '../../../components/Disclosure'
import { summarizeToolArgs } from '../../agent/toolfmt'
import { ChatConfigProvider, type ChatUIConfig, resolveChatConfig } from '../../core/config'
import type { ChatMessage, MessagePart, ToolCallPart } from '../../types'
import AgentMessageParts from './AgentMessageParts'

// A call's row words its arguments each time it is drawn, so this counts the calls drawn.
vi.mock('../../agent/toolfmt', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../agent/toolfmt')>()
  return { ...actual, summarizeToolArgs: vi.fn(actual.summarizeToolArgs) }
})
// A run's line is a Disclosure, so this counts the run's lines drawn.
vi.mock('../../../components/Disclosure', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../components/Disclosure')>()
  return { ...actual, Disclosure: vi.fn(actual.Disclosure) }
})
vi.mock('../../ui/Markdown', () => ({
  __esModule: true,
  default: ({ children }: { children: string }) => <div>{children}</div>,
}))

const drawn = vi.mocked(summarizeToolArgs)
const lines = vi.mocked(Disclosure)
const config = resolveChatConfig()

const call = (i: number, over: Partial<ToolCallPart> = {}): ToolCallPart => ({
  kind: 'tool_call',
  id: `t${i}`,
  name: i % 2 ? 'ReadFile' : 'Bash',
  args: JSON.stringify(i % 2 ? { path: `file-${i}.ts` } : { command: `ls dir-${i}` }),
  status: 'ok',
  result: 'out',
  ...over,
})

const turn = (parts: MessagePart[]): ChatMessage => ({ id: 'm', role: 'assistant', parts })

function view(parts: MessagePart[], foldEveryRun: boolean) {
  return (
    <ChatConfigProvider value={config}>
      <AgentMessageParts message={turn(parts)} isStreaming foldEveryRun={foldEveryRun} />
    </ChatConfigProvider>
  )
}

/** Opens each run, which draws its calls. */
function openRuns() {
  for (const run of screen.getAllByTestId('tool-rollup')) {
    fireEvent.click(within(run).getAllByRole('button')[0] as HTMLElement)
  }
}

beforeEach(() => {
  drawn.mockClear()
  lines.mockClear()
})

// A reply streams into the message that holds the turn's calls, so every token of it renders
// that message again, and a long turn holds hundreds of calls.
describe.each([
  ['folding every run', true],
  ['folding runs of two or more', false],
])('a turn streaming a reply after its calls, %s', (_, foldEveryRun) => {
  const done = Array.from({ length: 6 }, (_, i) => call(i))
  const reply = (text: string): MessagePart[] => [...done, { kind: 'text', text }]

  // A long turn folds thousands of calls, and most runs are never opened.
  it('draws none of the calls of a run until it is opened', () => {
    render(view(reply('Look'), foldEveryRun))
    expect(drawn).not.toHaveBeenCalled()
    expect(screen.getByTestId('tool-rollup')).toHaveTextContent('ran 3 shell commands')

    openRuns()
    expect(drawn).toHaveBeenCalledTimes(done.length)
  })

  it('draws none of its finished calls again for a token of the reply', () => {
    const { rerender } = render(view(reply('Look'), foldEveryRun))
    openRuns()
    expect(drawn).toHaveBeenCalledTimes(done.length)

    drawn.mockClear()
    rerender(view(reply('Looking'), foldEveryRun))
    rerender(view(reply('Looking at it'), foldEveryRun))

    expect(drawn).not.toHaveBeenCalled()
    expect(screen.getByText('Looking at it')).toBeInTheDocument()
    expect(screen.getByTestId('tool-rollup')).toHaveTextContent('ran 3 shell commands')
  })

  it("draws the run's line once, not again for each token of the reply, in one commit a token", () => {
    let commits = 0
    const counted = (text: string) => (
      <Profiler id="turn" onRender={() => commits++}>
        {view(reply(text), foldEveryRun)}
      </Profiler>
    )
    const { rerender } = render(counted('Look'))
    expect(lines).toHaveBeenCalledTimes(1)

    lines.mockClear()
    commits = 0
    rerender(counted('Looking'))
    rerender(counted('Looking at it'))

    expect(commits).toBe(2)
    expect(lines).not.toHaveBeenCalled()
    expect(screen.getByText('Looking at it')).toBeInTheDocument()
    expect(screen.getByTestId('tool-rollup')).toHaveTextContent('ran 3 shell commands')
  })

  it('hands the calls of a run the reader opened the reply as it streams', () => {
    // A host's line under each shell command, which reads the reply it is handed.
    const footed = resolveChatConfig({
      slots: {
        toolFooters: {
          Bash: ({ message }) => (
            <span data-testid="footer">
              {message.parts?.findLast((p) => p.kind === 'text')?.text}
            </span>
          ),
        },
      },
    })
    const host = (text: string) => (
      <ChatConfigProvider value={footed}>
        <AgentMessageParts message={turn(reply(text))} isStreaming foldEveryRun={foldEveryRun} />
      </ChatConfigProvider>
    )
    const { rerender } = render(host('Look'))
    openRuns()
    rerender(host('Looking'))
    expect(screen.getAllByTestId('footer').map((f) => f.textContent)).toEqual([
      'Looking',
      'Looking',
      'Looking',
    ])
    // Folded again, the calls stay drawn, and still read the reply as it is.
    openRuns()
    rerender(host('Looking at it'))
    expect(screen.getAllByTestId('footer').map((f) => f.textContent)).toEqual([
      'Looking at it',
      'Looking at it',
      'Looking at it',
    ])
  })

  it('draws again only the call that changed', () => {
    const running = call(6, { status: 'running', result: undefined as never })
    const text: MessagePart = { kind: 'text', text: 'Looking' }
    const { rerender } = render(view([...done, running, text], foldEveryRun))
    openRuns()

    drawn.mockClear()
    rerender(view([...done, { ...running, status: 'ok', result: 'done' }, text], foldEveryRun))

    expect(drawn.mock.calls.map(([, args]) => args)).toEqual([running.args])
  })
})

describe("a run's sentence", () => {
  it('says what the run holds as calls join it and finish', () => {
    const { rerender } = render(view([call(1)], true))
    expect(screen.getByTestId('tool-rollup')).toHaveTextContent('Read 1 file')

    rerender(view([call(1), call(3, { status: 'running' })], true))
    expect(screen.getByTestId('tool-rollup')).toHaveTextContent('Reading 2 files…')

    rerender(view([call(1), call(3)], true))
    expect(screen.getByTestId('tool-rollup')).toHaveTextContent('Read 2 files')
    expect(screen.getByTestId('tool-rollup')).not.toHaveTextContent('…')
  })

  it("takes a host's words for a tool as they change", () => {
    const worded = (word: string) =>
      resolveChatConfig({
        slots: {
          toolPresentation: (part) =>
            part.name === 'cost_summary'
              ? { label: 'Checked costs', rollup: (n) => `${word} costs for ${n} allocations` }
              : undefined,
        },
      })
    const parts = [0, 1].map((i) => call(i, { name: 'cost_summary', args: '{}' }))
    const host = (word: string) => (
      <ChatConfigProvider value={worded(word)}>
        <AgentMessageParts message={turn(parts)} />
      </ChatConfigProvider>
    )
    const { rerender } = render(host('checked'))
    expect(screen.getByTestId('tool-rollup')).toHaveTextContent('Checked costs for 2 allocations')
    rerender(host('summed'))
    expect(screen.getByTestId('tool-rollup')).toHaveTextContent('Summed costs for 2 allocations')
  })

  it('words a folded run of finished calls once, not again for each token of the reply', () => {
    const toolPresentation = vi.fn<
      NonNullable<NonNullable<ChatUIConfig['slots']>['toolPresentation']>
    >((part) =>
      part.name === 'cost_summary'
        ? { label: 'Checked costs', rollup: (n) => `checked costs for ${n} allocations` }
        : undefined,
    )
    const worded = resolveChatConfig({ slots: { toolPresentation } })
    const calls = [0, 1].map((i) => call(i, { name: 'cost_summary', args: '{}' }))
    const host = (text: string) => (
      <ChatConfigProvider value={worded}>
        <AgentMessageParts message={turn([...calls, { kind: 'text', text }])} isStreaming />
      </ChatConfigProvider>
    )
    const { rerender } = render(host('Look'))
    expect(screen.getByTestId('tool-rollup')).toHaveTextContent('Checked costs for 2 allocations')
    const worder = () =>
      toolPresentation.mock.calls.filter(([part]) => calls.includes(part as ToolCallPart))
    expect(worder().length).toBeGreaterThan(0)

    toolPresentation.mockClear()
    lines.mockClear()
    rerender(host('Looking'))
    rerender(host('Looking at it'))
    expect(screen.getByText('Looking at it')).toBeInTheDocument()
    expect(worder()).toEqual([])
    expect(lines).not.toHaveBeenCalled()
    expect(screen.getByTestId('tool-rollup')).toHaveTextContent('Checked costs for 2 allocations')
  })
})

// A run that skips a token of the reply must still hand what it draws the messages as they are.
describe("a folded run's calls", () => {
  it('hands the calls of a run the reader opened the message each came from, as it is now', () => {
    const footed = resolveChatConfig({
      slots: {
        toolFooters: {
          Bash: ({ message }) => <span data-testid="footer">{message.id}</span>,
        },
      },
    })
    // A run that begins in the message before this one, whose calls stay as they were while that
    // message is handed over again, as a host does when it changes.
    const lead = [call(0), call(2)]
    const own = call(4)
    const host = (before: string, text: string) => (
      <ChatConfigProvider value={footed}>
        <AgentMessageParts
          message={turn([own, { kind: 'text', text }])}
          seam={{
            lead: lead.map((part) => ({
              part,
              message: { id: before, role: 'assistant', parts: lead },
            })),
            cut: 0,
          }}
          isStreaming
          foldEveryRun
        />
      </ChatConfigProvider>
    )
    const { rerender } = render(host('a', 'Look'))
    openRuns()
    expect(screen.getAllByTestId('footer').map((f) => f.textContent)).toEqual(['a', 'a', 'm'])
    rerender(host('b', 'Looking'))
    expect(screen.getAllByTestId('footer').map((f) => f.textContent)).toEqual(['b', 'b', 'm'])
  })

  it('hands a call still running in a folded run the reply as it streams', () => {
    const footed = resolveChatConfig({
      slots: {
        toolFooters: {
          Bash: ({ message }) => (
            <span data-testid="footer">
              {message.parts?.findLast((p) => p.kind === 'text')?.text}
            </span>
          ),
        },
      },
    })
    const done = call(1)
    const running = call(2, { status: 'running', result: undefined as never })
    const host = (text: string) => (
      <ChatConfigProvider value={footed}>
        <AgentMessageParts
          message={turn([done, running, { kind: 'text', text }])}
          isStreaming
          foldEveryRun
        />
      </ChatConfigProvider>
    )
    vi.useFakeTimers()
    try {
      const { rerender } = render(host('Look'))
      // A new call keeps to the run's line for a moment before it shows under it.
      act(() => vi.advanceTimersByTime(1500))
      rerender(host('Looking'))
      expect(screen.getByTestId('footer')).toHaveTextContent('Looking')
    } finally {
      vi.useRealTimers()
    }
  })
})
