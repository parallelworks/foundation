// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { render } from '@testing-library/react'
import type { useChat, useChatStream } from '../core/ChatProvider'
import type { ChatMessage as Message } from '../types'
import ChatMessageList from './ChatMessageList'

type ChatState = ReturnType<typeof useChat> & ReturnType<typeof useChatStream>

const idleChat = {
  adapter: { attachments: undefined },
  isStreaming: false,
  isThinking: false,
  streamingContent: '',
  streamingReasoning: '',
  streamingParts: [],
  thinkingStartTime: null,
} as unknown as ChatState

vi.mock('../core/ChatProvider', () => ({
  useChat: () => idleChat,
  useChatStream: () => idleChat,
}))

// A row that, like a tool call's status, says something to screen readers alone.
vi.mock('./ChatMessage', () => ({
  __esModule: true,
  default: ({ message }: { message: Message }) => (
    <p>
      {message.content}
      <span className="sr-only">{`status of ${message.id}`}</span>
    </p>
  ),
}))

// jsdom loads no Tailwind: the position utilities as Tailwind writes them.
const utilities = document.createElement('style')
utilities.textContent =
  '.relative { position: relative } .absolute, .sr-only { position: absolute } .sticky { position: sticky }'
document.head.append(utilities)

/** The box an absolutely positioned element is placed and scrolled by: its nearest positioned ancestor. */
function containingBlock(el: Element): Element | null {
  for (let at = el.parentElement; at; at = at.parentElement) {
    if (getComputedStyle(at).position !== 'static') {
      return at
    }
  }
  return null
}

function expectPlacedByThread(el: Element) {
  const thread = el.closest('.chat-thread')
  expect(thread).toHaveClass('overflow-y-auto')
  const block = containingBlock(el)
  expect(block === thread || !!thread?.contains(block)).toBe(true)
}

describe.each([
  ['with the prompt pinned', true],
  ['with the prompt scrolling away', false],
])('the thread, %s,', (_, pinPrompt) => {
  it('places what sits absolutely in its rows by itself, so it scrolls with them and overflows nothing around the thread', () => {
    const messages: Message[] = [
      { id: 'm1', role: 'user', content: 'a question' },
      { id: 'm2', role: 'assistant', content: 'an answer' },
    ]
    const { getByText } = render(
      <ChatMessageList messages={messages} allMessages={messages} pinPrompt={pinPrompt} />,
    )
    expectPlacedByThread(getByText('status of m1'))
    expectPlacedByThread(getByText('status of m2'))
  })

  it('does the same before the first message', () => {
    const { getByText } = render(
      <ChatMessageList
        messages={[]}
        allMessages={[]}
        pinPrompt={pinPrompt}
        footer={<span className="sr-only">said for screen readers only</span>}
      />,
    )
    expectPlacedByThread(getByText('said for screen readers only'))
  })
})
