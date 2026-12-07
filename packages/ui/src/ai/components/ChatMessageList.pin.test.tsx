// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import type { useChat, useChatStream } from '../core/ChatProvider'
import type { ChatMessage as Message } from '../types'
import ChatMessageList, { type ChatMessageListHandle } from './ChatMessageList'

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

vi.mock('../core/ChatProvider', () => ({
  useChat: () => mockChat,
  useChatStream: () => mockChat,
}))

vi.mock('./ChatMessage', () => ({
  __esModule: true,
  default: () => <div />,
}))

const reducedMotion = vi.hoisted(() => ({ on: false }))
vi.mock('../../reducedMotion', () => ({ prefersReducedMotion: () => reducedMotion.on }))

const conversation: Message[] = [
  { id: 'p1', role: 'user', content: 'Why does shard 12 fail?' },
  { id: 'a1', role: 'assistant', content: 'The form waits on a slow asset.' },
  { id: 'p2', role: 'user', content: 'Open a PR for the fix\nand attach the shots' },
  { id: 'a2', role: 'assistant', content: 'Opened it.' },
]

afterEach(() => {
  reducedMotion.on = false
  vi.useRealTimers()
})

function rect(top: number, bottom: number): DOMRect {
  return { top, bottom, left: 0, right: 800, width: 800, height: bottom - top } as DOMRect
}

function renderList(messages = conversation, pinPrompt = true) {
  const ref = createRef<ChatMessageListHandle>()
  const list = (next: Message[]) => (
    <ChatMessageList ref={ref} messages={next} allMessages={next} pinPrompt={pinPrompt} />
  )
  const { rerender } = render(list(messages))
  return { log: screen.getByRole('log'), ref, rerender: (next: Message[]) => rerender(list(next)) }
}

/** Places each prompt's row against a 600px view whose top is at 0, moving
 *  with the list's scroll from here, then scrolls so the list reads where they are. */
function scrollToRows(log: HTMLElement, rows: Record<string, [number, number]>) {
  log.getBoundingClientRect = () => rect(0, 600)
  const at = log.scrollTop
  for (const row of log.querySelectorAll<HTMLElement>('[data-prompt]')) {
    const [top, bottom] = rows[row.dataset['prompt'] ?? ''] ?? [2000, 2050]
    row.getBoundingClientRect = () => rect(top + at - log.scrollTop, bottom + at - log.scrollTop)
  }
  fireEvent.scroll(log)
}

async function nextFrame() {
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
}

/** Scrolled into the second turn, with its prompt above the view, and the pin showing it.
 *  Frames run on the clock from here, so a test steps through a glide. */
function pinSecondPrompt() {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
  const { log, ref, rerender } = renderList()
  log.scrollTop = 1000
  scrollToRows(log, { p1: [-900, -850], p2: [-300, -250] })
  act(() => vi.advanceTimersToNextFrame())
  return { log, ref, rerender, pin: screen.getByRole('button', { name: /Go to message/ }) }
}

describe('ChatMessageList pinned prompt', () => {
  it("pins the first line of the turn's prompt once it scrolls above the view", async () => {
    const { log } = renderList()
    scrollToRows(log, { p1: [-900, -850], p2: [-300, -250] })

    const pin = await screen.findByRole('button', {
      name: 'Go to message: Open a PR for the fix…',
    })
    expect(pin).toHaveTextContent('Open a PR for the fix…')
  })

  it('shows nothing while any of the prompt is still on screen', async () => {
    const { log } = renderList()
    scrollToRows(log, { p1: [-900, -850], p2: [-30, 20] })
    await nextFrame()

    expect(screen.queryByRole('button', { name: /Go to message/ })).not.toBeInTheDocument()
  })

  it('pins nothing when a prompt starts right at the top of the view', async () => {
    const { log } = renderList()
    scrollToRows(log, { p1: [-900, -850], p2: [0, 50] })
    await nextFrame()

    expect(screen.queryByRole('button', { name: /Go to message/ })).not.toBeInTheDocument()
  })

  it("pins an earlier turn's prompt while that turn is in view", async () => {
    const { log } = renderList()
    scrollToRows(log, { p1: [-400, -350], p2: [500, 550] })

    expect(
      await screen.findByRole('button', { name: 'Go to message: Why does shard 12 fail?' }),
    ).toBeInTheDocument()
  })

  it("hides the pin in a turn opened without text, rather than pin the last turn's", async () => {
    const withPicture: Message[] = [
      ...conversation,
      { id: 'p3', role: 'user', content: '' },
      { id: 'a3', role: 'assistant', content: 'The sidebar is blank in that picture.' },
    ]
    const { log } = renderList(withPicture)
    scrollToRows(log, { p1: [-1500, -1450], p2: [-900, -850], p3: [-300, -250] })
    await nextFrame()

    expect(screen.queryByRole('button', { name: /Go to message/ })).not.toBeInTheDocument()
  })

  it('glides the reader back to the prompt and moves focus to it', () => {
    const { log, pin } = pinSecondPrompt()

    fireEvent.click(pin)
    expect(document.activeElement).toBe(log.querySelector('[data-prompt="p2"]'))

    act(() => vi.advanceTimersToNextFrame())
    expect(log.scrollTop).toBeLessThan(1000)
    expect(log.scrollTop).toBeGreaterThan(700)

    act(() => vi.advanceTimersByTime(1000))
    expect(log.scrollTop).toBe(700)
  })

  it('leaves the scroll to a reader who scrolls while it glides', () => {
    const { log, pin } = pinSecondPrompt()
    fireEvent.click(pin)
    act(() => vi.advanceTimersToNextFrame())

    fireEvent.wheel(log, { deltaY: 40 })
    const left = log.scrollTop
    act(() => vi.advanceTimersByTime(1000))

    expect(log.scrollTop).toBe(left)
  })

  it.each([
    ['Jump to latest', (list: ChatMessageListHandle) => list.jumpToLatest()],
    ["a search's jump to a match", (list: ChatMessageListHandle) => void list.reveal('a2')],
  ])('leaves the scroll to %s made while it glides', (_, jump) => {
    const { log, ref, pin } = pinSecondPrompt()
    fireEvent.click(pin)
    act(() => vi.advanceTimersToNextFrame())

    act(() => jump(ref.current as ChatMessageListHandle))
    const left = log.scrollTop
    act(() => vi.advanceTimersByTime(1000))

    expect(log.scrollTop).toBe(left)
  })

  it('leaves the scroll to Jump to latest after the pin is clicked twice', () => {
    const { log, ref, pin } = pinSecondPrompt()
    fireEvent.click(pin)
    act(() => vi.advanceTimersToNextFrame())
    fireEvent.click(pin)
    act(() => vi.advanceTimersToNextFrame())

    act(() => ref.current?.jumpToLatest())
    const left = log.scrollTop
    act(() => vi.advanceTimersByTime(1000))

    expect(log.scrollTop).toBe(left)
  })

  it('stops once its prompt is gone, as when another conversation opens', () => {
    const { log, rerender, pin } = pinSecondPrompt()
    fireEvent.click(pin)
    act(() => vi.advanceTimersToNextFrame())

    rerender([{ id: 'q1', role: 'user', content: 'Deploy the fix' }])
    const left = log.scrollTop
    act(() => vi.advanceTimersByTime(1000))

    expect(log.scrollTop).toBe(left)
  })

  it('goes back to the prompt at once for a reader who asked for less motion', () => {
    reducedMotion.on = true
    const { log, pin } = pinSecondPrompt()

    fireEvent.click(pin)

    expect(log.scrollTop).toBe(700)
  })

  it('leaves the rows unmarked when the host does not pin prompts', () => {
    const { log } = renderList(conversation, false)

    expect(log.querySelector('[data-prompt]')).toBeNull()
  })
})
