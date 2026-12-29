// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { render, screen, waitFor } from '@testing-library/react'
import type { useChat, useChatStream } from '../core/ChatProvider'
import { createTextIndex } from '../core/textIndex'
import type { ChatMessage as Message } from '../types'
import ChatMessageList from './ChatMessageList'

type ChatState = ReturnType<typeof useChat> & ReturnType<typeof useChatStream>

const mockChat = {
  adapter: { attachments: undefined },
  isStreaming: false,
  isThinking: false,
  streamingContent: '',
  streamingReasoning: '',
  streamingParts: [],
  thinkingStartTime: null,
} as unknown as ChatState

// The list reads the stream each time it renders.
const listRenders = vi.hoisted(() => ({ count: 0 }))

vi.mock('../core/ChatProvider', () => ({
  useChat: () => mockChat,
  useChatStream: () => {
    listRenders.count++
    return mockChat
  },
}))

vi.mock('./ChatMessage', () => ({
  __esModule: true,
  default: function Row({ message }: { message: Message }) {
    return <div data-testid="chat-message">{message.content}</div>
  },
}))

/** A turn whose reply made 32 tool calls. */
function turn(n: number): Message[] {
  return [
    { id: `u${n}`, role: 'user', content: `Question ${n}` },
    {
      id: `a${n}`,
      role: 'assistant',
      parts: Array.from({ length: 32 }, (_, i) => ({
        kind: 'tool_call' as const,
        id: `call-${n}-${i}`,
        name: 'ReadFile',
        args: '{}',
        status: 'ok' as const,
      })),
    },
  ]
}

/** The rows each batch draws out of sight, by id: a batch is drawn, read and let go of at once. */
function watchBatches(): { batches: string[][]; stop: () => void } {
  const batches: string[][] = []
  const watch = new MutationObserver((records) => {
    const read = records.flatMap((r) =>
      r.target instanceof Element && !r.target.closest('[data-transcript]')
        ? [...r.addedNodes].flatMap((n) =>
            n instanceof HTMLElement && n.dataset['row'] ? [n.dataset['row']] : [],
          )
        : [],
    )
    if (read.length > 0) {
      batches.push(read)
    }
  })
  watch.observe(document.body, { childList: true, subtree: true })
  return { batches, stop: () => watch.disconnect() }
}

describe('ChatMessageList reading for a search', () => {
  it("reads about 25 parts at a time, so a batch fits in a phone's frame", async () => {
    // Turns of a prompt and a reply of 9 calls: 11 parts, as the list counts them.
    const conversation = Array.from({ length: 30 }, (_, n): Message[] => [
      { id: `u${n}`, role: 'user', content: `Question ${n}` },
      {
        id: `a${n}`,
        role: 'assistant',
        parts: Array.from({ length: 9 }, (_, i) => ({
          kind: 'tool_call' as const,
          id: `call-${n}-${i}`,
          name: 'ReadFile',
          args: '{}',
          status: 'ok' as const,
        })),
      },
    ]).flat()
    const parts = new Map(conversation.map((m) => [m.id, 1 + (m.parts?.length ?? 0)]))
    const index = createTextIndex()
    const { batches, stop } = watchBatches()

    render(
      <ChatMessageList
        messages={conversation}
        allMessages={conversation}
        textIndex={index}
        indexing
      />,
    )
    await waitFor(() => expect(index.get(conversation[0] as Message)).toBe('Question 0'))
    stop()

    const sizes = batches.map((ids) => ids.reduce((sum, id) => sum + (parts.get(id) ?? 0), 0))
    expect(sizes.length).toBeGreaterThan(5)
    // Each stops at the message that takes it to 25 parts.
    for (const size of sizes) {
      expect(size).toBeLessThanOrEqual(25 + 10)
    }
  })

  it('draws each batch it reads out of sight without drawing the list again', async () => {
    const conversation = Array.from({ length: 10 }, (_, n) => turn(n + 1)).flat()
    const index = createTextIndex()
    const props = { messages: conversation, allMessages: conversation, textIndex: index }
    const { rerender } = render(<ChatMessageList {...props} />)
    const { batches, stop } = watchBatches()
    const before = listRenders.count

    rerender(<ChatMessageList {...props} indexing />)
    await waitFor(() => expect(index.get(conversation[0] as Message)).toBe('Question 1'))
    stop()

    expect(batches.length).toBeGreaterThanOrEqual(3)
    // Once for the search asking it to read, and never for a batch.
    expect(listRenders.count - before).toBe(1)
    expect(screen.getAllByTestId('chat-message').length).toBeLessThan(conversation.length)
  })
})
