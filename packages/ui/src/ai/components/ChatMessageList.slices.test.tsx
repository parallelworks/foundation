// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { type ComponentProps, createRef } from 'react'
import { ChatConfigProvider, resolveChatConfig } from '../core/config'
import { SLICE_PARTS } from '../core/replySlices'
import type { ChatMessage as Message, MessagePart, ToolCallPart } from '../types'
import ChatMessageList, { type ChatMessageListHandle } from './ChatMessageList'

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

function read(i: number): ToolCallPart {
  return {
    kind: 'tool_call',
    id: `read-${i}`,
    name: 'ReadFile',
    args: JSON.stringify({ path: `src/file-${i}.ts` }),
    status: 'ok',
    result: `contents of file ${i}`,
  }
}

const reads = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => read(from + i))
const note = (i: number): MessagePart => ({ kind: 'text', text: `Note ${i}.` })
const notes = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => note(from + i))

const prompt: Message = { id: 'u1', role: 'user', content: 'Read every file in the package.' }

type ListProps = Partial<ComponentProps<typeof ChatMessageList>>

function renderList(messages: Message[], props: ListProps = {}, config = resolveChatConfig({})) {
  const ref = createRef<ChatMessageListHandle>()
  const list = (next: Message[], nextProps: ListProps) => (
    <ChatConfigProvider value={config}>
      <ChatMessageList ref={ref} messages={next} allMessages={next} {...nextProps} />
    </ChatConfigProvider>
  )
  const result = render(list(messages, props))
  return {
    ref,
    rerender: (next: Message[], nextProps: ListProps = props) =>
      result.rerender(list(next, nextProps)),
  }
}

const rows = () => [...document.querySelectorAll<HTMLElement>('[data-transcript] > [data-row]')]
const row = (id: string) => rows().find((r) => r.dataset['row'] === id) as HTMLElement
/** The row of the slice of a1 that its part `i` is in. */
const sliceOf = (i: number) => row(`a1::${Math.floor(i / SLICE_PARTS)}`)

async function nextFrame() {
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
}

describe('ChatMessageList drawing a reply in slices', () => {
  it('folds a run of calls across slices once, with the whole count, in the slice it ends in', () => {
    renderList([prompt, { id: 'a1', role: 'assistant', parts: reads(0, 300) }], {
      foldEveryRun: true,
    })

    const runs = screen.getAllByTestId('tool-rollup')
    expect(runs).toHaveLength(1)
    expect(runs[0]).toHaveTextContent('Read 300 files')
    expect(within(sliceOf(299)).getByTestId('tool-rollup')).toBe(runs[0])
  })

  it('copies the whole reply from under its last slice, and offers no copy under the others', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
    const parts = [note(0), ...reads(1, 299), note(299)]
    renderList([prompt, { id: 'a1', role: 'assistant', parts }], { foldEveryRun: true })

    expect(
      within(sliceOf(299 - SLICE_PARTS)).queryByRole('button', { name: 'Copy message' }),
    ).toBeNull()
    await act(async () => {
      fireEvent.click(within(sliceOf(299)).getByRole('button', { name: 'Copy message' }))
    })

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('Note 0.\n\nNote 299.')
  })

  it("asks a host's actions about the reply it gave, and offers them under its last slice alone", () => {
    const asked = new Set<string>()
    const parts = [note(0), ...reads(1, 299), note(299)]
    renderList([prompt, { id: 'a1', role: 'assistant', parts }], {
      messageActions: (message) => {
        asked.add(message.id)
        return [{ label: 'Branch from here', icon: <span />, onClick: () => {} }]
      },
    })

    expect(
      within(sliceOf(299 - SLICE_PARTS)).queryByRole('button', { name: 'Branch from here' }),
    ).toBeNull()
    expect(within(sliceOf(299)).getByRole('button', { name: 'Branch from here' })).toBeVisible()
    expect(asked.has('a1')).toBe(true)
    expect([...asked].filter((id) => id !== 'a1' && id !== 'u1')).toEqual([])
  })

  it("copies a reply whose start isn't given through the host, by the reply's own id", async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
    const loadReply = vi.fn(async () => 'The whole reply.')
    renderList([{ id: 'a1', role: 'assistant', continues: true, parts: notes(0, 300) }], {
      loadReply,
    })

    await act(async () => {
      fireEvent.click(within(sliceOf(299)).getByRole('button', { name: 'Copy message' }))
    })

    expect(loadReply).toHaveBeenCalledWith('a1')
  })

  it('keeps each part where it was drawn as the reply grows', () => {
    const parts = notes(0, 300)
    const { rerender } = renderList([prompt, { id: 'a1', role: 'assistant', parts }])
    const drawn = screen.getByText('Note 260.')

    rerender([prompt, { id: 'a1', role: 'assistant', parts: [...parts, ...notes(300, 330)] }])

    expect(screen.getByText('Note 260.')).toBe(drawn)
    expect(within(sliceOf(260)).getByText('Note 260.')).toBe(drawn)
    expect(within(sliceOf(329)).getByText('Note 329.')).toBeInTheDocument()
  })

  it('hands a host the whole reply for a call in any of its slices', () => {
    const seen: Message[] = []
    const config = resolveChatConfig({
      slots: {
        toolPresentation: (part, message) => {
          if (part.id === 'read-280' && message) {
            seen.push(message)
          }
          return undefined
        },
      },
    })
    const reply: Message = {
      id: 'a1',
      role: 'assistant',
      parts: [...notes(0, 280), ...reads(280, 300)],
    }

    renderList([prompt, reply], {}, config)

    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((m) => m === reply)).toBe(true)
  })

  it('opens a run in a slice as the reader left it once the slice is drawn again', async () => {
    const parts = [...notes(0, 297), ...reads(297, 300)]
    const { ref } = renderList([prompt, { id: 'a1', role: 'assistant', parts }], {
      foldEveryRun: true,
    })
    fireEvent.click(within(sliceOf(299)).getByText('Read 3 files'))
    expect(within(sliceOf(299)).getByText('src/file-299.ts', { exact: false })).toBeInTheDocument()

    let revealed: Promise<void> | undefined
    act(() => {
      revealed = ref.current?.reveal('a1')
    })
    await revealed
    expect(sliceOf(299)).toBeUndefined()
    act(() => ref.current?.jumpToLatest())

    expect(within(sliceOf(299)).getByText('src/file-299.ts', { exact: false })).toBeInTheDocument()
  })

  it("pins the prompt of the turn a slice is in while the prompt isn't drawn, and a click draws it", async () => {
    renderList([prompt, { id: 'a1', role: 'assistant', parts: notes(0, 300) }], {
      pinPrompt: true,
    })
    expect(row('u1')).toBeUndefined()
    await nextFrame()

    const pin = screen.getByRole('button', {
      name: 'Go to message: Read every file in the package.',
    })
    await act(async () => {
      fireEvent.click(pin)
    })

    expect(row('u1')).toHaveFocus()
  })
})
