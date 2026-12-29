// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { ChatConfigProvider, resolveChatConfig } from '../core/config'
import { createRowMemory, RowMemoryContext } from '../core/rowMemory'
import type { ChatMessage as Message, MessagePart } from '../types'
import AgentMessageParts from './agent/AgentMessageParts'
import ChatMessageList from './ChatMessageList'

const chat = {
  adapter: { attachments: undefined },
  isStreaming: false,
  isThinking: false,
  streamingContent: '',
  streamingReasoning: '',
  streamingParts: [],
  thinkingStartTime: null,
}

vi.mock('../core/ChatProvider', () => ({
  useChat: () => chat,
  useChatStream: () => chat,
  useChatModelName: () => undefined,
  useChatAttachments: () => undefined,
}))

vi.mock('../ui/Markdown', () => ({
  __esModule: true,
  default: ({ children }: { children: string }) => <p>{children}</p>,
}))

const toast = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }))
vi.mock('../../components/Toast', () => ({ toast }))

function read(id: string, path: string): MessagePart {
  return {
    kind: 'tool_call',
    id,
    name: 'ReadFile',
    args: JSON.stringify({ path }),
    status: 'ok',
    result: `contents of ${path}`,
  }
}

const prompt: Message = { id: 'u1', role: 'user', content: 'Why does the form hang?' }
// One reply the host split where a page starts: three reads end the first
// page, and two more and the answer start the next.
const replyStart: Message = {
  id: 'a1',
  role: 'assistant',
  parts: [
    { kind: 'text', text: 'Reading the form code.' },
    read('r1', 'form.ts'),
    read('r2', 'wait.ts'),
    read('r3', 'retry.ts'),
  ],
}
const replyEnd: Message = {
  id: 'a1-2',
  role: 'assistant',
  continues: true,
  parts: [
    read('r4', 'hero.ts'),
    read('r5', 'image.ts'),
    { kind: 'text', text: 'The form waits on the hero image.' },
  ],
}

type ListProps = Partial<ComponentProps<typeof ChatMessageList>>

function renderList(messages: Message[], props: ListProps = {}) {
  const list = (next: Message[], nextProps: ListProps) => (
    <ChatMessageList messages={next} allMessages={next} {...nextProps} />
  )
  const result = render(list(messages, props))
  return {
    rerender: (next: Message[], nextProps: ListProps = props) =>
      result.rerender(list(next, nextProps)),
  }
}

const rows = () => [...document.querySelectorAll<HTMLElement>('[data-row]')]
const row = (id: string) => rows().find((r) => r.dataset['row'] === id) as HTMLElement

describe('ChatMessageList drawing a reply split where a page starts', () => {
  it.each([
    ['folding every run', true],
    ['folding runs of finished calls', false],
  ])('folds a run of calls across the split once, %s', (_, foldEveryRun) => {
    renderList([prompt, replyStart, replyEnd], { foldEveryRun })

    const runs = screen.getAllByTestId('tool-rollup')
    expect(runs).toHaveLength(1)
    expect(runs[0]).toHaveTextContent('Read 5 files')
    // In the row of the message the run ends in, after the text before it.
    expect(within(row('a1-2')).getByTestId('tool-rollup')).toBe(runs[0])
    expect(row('a1')).toHaveTextContent('Reading the form code.')
  })

  it('leaves no room or actions between the two messages, and copies the whole reply', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
    renderList([prompt, replyStart, replyEnd], { foldEveryRun: true })

    expect(row('a1').firstElementChild).toHaveClass('pb-0')
    expect(row('a1').firstElementChild).not.toHaveClass('py-3')
    expect(row('a1-2').firstElementChild).toHaveClass('pt-0')
    expect(within(row('a1')).queryByRole('button', { name: 'Copy message' })).toBeNull()
    expect(within(row('a1-2')).getAllByRole('button', { name: 'Copy message' })).toHaveLength(1)

    await act(async () => {
      fireEvent.click(within(row('a1-2')).getByRole('button', { name: 'Copy message' }))
    })

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      'Reading the form code.\n\nThe form waits on the hero image.',
    )
  })

  it('draws a message that continues one it was not given on its own', () => {
    renderList([replyEnd], { foldEveryRun: true })

    expect(screen.getByTestId('tool-rollup')).toHaveTextContent('Read 2 files')
  })

  it('keeps a run open as the page it started on arrives, and counts its calls from there', () => {
    const { rerender } = renderList([replyEnd], { foldEveryRun: true })
    fireEvent.click(screen.getByRole('button', { name: /Read 2 files/ }))
    expect(screen.getByRole('button', { name: /Read 2 files/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    )

    const folded = screen.getByTestId('tool-rollup')

    rerender([prompt, replyStart, replyEnd])

    // The same run, not one drawn afresh, so nothing in it moves or closes.
    expect(screen.getByTestId('tool-rollup')).toBe(folded)
    const run = screen.getByRole('button', { name: /Read 5 files/ })
    expect(run).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getAllByTestId('tool-rollup')).toHaveLength(1)
    expect(within(row('a1-2')).getAllByText(/form\.ts/).length).toBeGreaterThan(0)
  })

  it('draws two messages apart when the second does not continue the first', () => {
    renderList([prompt, replyStart, { ...replyEnd, continues: undefined }], { foldEveryRun: true })

    expect(screen.getAllByTestId('tool-rollup')).toHaveLength(2)
    expect(within(row('a1')).getByRole('button', { name: 'Copy message' })).toBeInTheDocument()
    expect(within(row('a1-2')).getByRole('button', { name: 'Copy message' })).toBeInTheDocument()
  })
})

describe('ChatMessageList drawing a reply still being written that continues the last message', () => {
  // The end of the reply whose start the host loaded above it, still being written.
  const writing: Message = {
    ...replyEnd,
    id: 'streaming',
    parts: [
      read('r4', 'hero.ts'),
      read('r5', 'image.ts'),
      { kind: 'text', text: 'The form waits' },
    ],
  }
  const fromStore = (reply: Message) => ({
    streamingStore: { subscribe: () => () => {}, getSnapshot: () => reply },
  })
  const replyRow = () => document.querySelector('[data-reply]') as HTMLElement

  it.each([
    ['streamingStore', fromStore(writing)],
    ['streamingMessage', { streamingMessage: writing }],
  ])('folds a run of calls across the two once, given the reply as its %s', (_, given) => {
    renderList([prompt, replyStart], { foldEveryRun: true, isStreaming: true, ...given })

    const runs = screen.getAllByTestId('tool-rollup')
    expect(runs).toHaveLength(1)
    expect(runs[0]).toHaveTextContent('Read 5 files')
    expect(within(replyRow()).getByTestId('tool-rollup')).toBe(runs[0])
    expect(row('a1')).toHaveTextContent('Reading the form code.')
  })

  it('leaves no room or actions between the message and the reply', () => {
    renderList([prompt, replyStart], {
      foldEveryRun: true,
      isStreaming: true,
      ...fromStore(writing),
    })

    expect(row('a1').firstElementChild).toHaveClass('pb-0')
    expect(within(row('a1')).queryByRole('button', { name: 'Copy message' })).toBeNull()
    expect(replyRow().firstElementChild).toHaveClass('pt-0')
  })

  it('draws the run as it was when the reply starts with something else', () => {
    const answering: Message = { ...writing, parts: [{ kind: 'text', text: 'The form waits' }] }
    renderList([prompt, replyStart], {
      foldEveryRun: true,
      isStreaming: true,
      ...fromStore(answering),
    })

    expect(screen.getAllByTestId('tool-rollup')).toHaveLength(1)
    expect(screen.getByTestId('tool-rollup')).toHaveTextContent('Read 3 files')
    expect(row('a1')).toHaveTextContent('Reading the form code.')
    expect(replyRow()).toHaveTextContent(/Read 3 files.*The form waits/)
  })

  it('leaves the last message as it is under a reply that does not continue it', () => {
    renderList([prompt, replyStart], {
      foldEveryRun: true,
      isStreaming: true,
      ...fromStore({ ...writing, continues: undefined }),
    })

    expect(screen.getAllByTestId('tool-rollup')).toHaveLength(2)
    expect(within(row('a1')).getByTestId('tool-rollup')).toHaveTextContent('Read 3 files')
    expect(within(row('a1')).getByRole('button', { name: 'Copy message' })).toBeInTheDocument()
  })
})

describe('ChatMessageList copying a reply whose start it was not given', () => {
  const later: Message[] = [
    replyEnd,
    { id: 'u2', role: 'user', content: 'Fix it' },
    { id: 'a2', role: 'assistant', content: 'Fixed.' },
  ]

  class FakeClipboardItem {
    items: Record<string, Promise<Blob>>
    constructor(items: Record<string, Promise<Blob>>) {
      this.items = items
    }
  }

  afterEach(() => vi.unstubAllGlobals())

  it('waits for the host to load the rest of it, and copies all of it', async () => {
    vi.stubGlobal('ClipboardItem', FakeClipboardItem)
    const written: string[] = []
    const write = vi.fn(async (items: FakeClipboardItem[]) => {
      const blob = await items[0]?.items['text/plain']
      written.push((await blob?.text()) ?? '')
    })
    Object.assign(navigator, { clipboard: { write, writeText: vi.fn() } })
    let resolve: (text: string) => void = () => {}
    const loadReply = vi.fn(() => new Promise<string>((r) => (resolve = r)))
    renderList(later, { foldEveryRun: true, loadReply })

    const copy = within(row('a1-2')).getByRole('button', { name: 'Copy message' })
    fireEvent.click(copy)
    // The write starts with the click, so the browser lets it finish once the text arrives.
    expect(write).toHaveBeenCalledTimes(1)
    expect(loadReply).toHaveBeenCalledWith('a1-2')
    expect(within(row('a1-2')).queryByRole('button', { name: 'Copied message' })).toBeNull()

    await act(async () => resolve('The whole reply.'))

    expect(written).toEqual(['The whole reply.'])
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled()
    expect(within(row('a1-2')).getByRole('button', { name: 'Copied message' })).toBeInTheDocument()
  })

  it('copies what it has when the host loads nothing more', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
    renderList(later, { foldEveryRun: true })

    await act(async () => {
      fireEvent.click(within(row('a1-2')).getByRole('button', { name: 'Copy message' }))
    })

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('The form waits on the hero image.')
  })
})

describe('AgentMessageParts continuing a run from the message before', () => {
  const lead = replyStart.parts?.slice(1).map((part) => ({ part, message: replyStart })) ?? []

  function drawn(memory: ReturnType<typeof createRowMemory>, seam?: { lead: typeof lead }) {
    return render(
      <ChatConfigProvider value={resolveChatConfig()}>
        <RowMemoryContext value={memory}>
          <AgentMessageParts
            message={replyEnd}
            foldEveryRun
            {...(seam ? { seam: { ...seam, cut: 0 } } : {})}
          />
        </RowMemoryContext>
      </ChatConfigProvider>,
    )
  }

  it('opens a run again when drawn again with the page above it, as the reader left it before it came', () => {
    const memory = createRowMemory()
    const first = drawn(memory)
    fireEvent.click(screen.getByRole('button', { name: /Read 2 files/ }))
    first.unmount()

    drawn(memory, { lead })

    expect(screen.getByRole('button', { name: /Read 5 files/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  it('opens a run again in the row it moved to as the reply grew past a split', () => {
    const memory = createRowMemory()
    const before = render(
      <ChatConfigProvider value={resolveChatConfig()}>
        <RowMemoryContext value={memory}>
          <AgentMessageParts message={replyStart} foldEveryRun />
        </RowMemoryContext>
      </ChatConfigProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Read 3 files/ }))
    before.unmount()

    drawn(memory, { lead })

    expect(screen.getByRole('button', { name: /Read 5 files/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })
})
