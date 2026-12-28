// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import {
  type ComponentProps,
  type CSSProperties,
  createRef,
  type RefObject,
  useImperativeHandle,
} from 'react'
import { mockCheckVisibility } from '../../test/visibility'
import type { ChatMessage as Message } from '../types'
import type ChatInput from './ChatInput'
import type ChatMessageList from './ChatMessageList'
import SessionView, { type SessionViewHandle } from './SessionView'

const chat = { isStreaming: false, stopStreaming: vi.fn() }
const markdown = { ready: true }
const sendList = vi.fn()
const recallComposer = vi.fn()
let listProps: ComponentProps<typeof ChatMessageList> | undefined
let composerProps: ComponentProps<typeof ChatInput> | undefined

vi.mock('../core/ChatProvider', () => ({
  useChat: () => chat,
}))

vi.mock('./ChatMessageList', () => ({
  __esModule: true,
  default: (props: ComponentProps<typeof ChatMessageList>) => {
    listProps = props
    useImperativeHandle(
      props.ref,
      () => ({
        jumpToLatest: vi.fn(),
        send: sendList,
        reveal: async () => {},
      }),
      [],
    )
    return (
      <div data-testid="list">
        {props.footer}
        {props.inputElement}
      </div>
    )
  },
}))

vi.mock('./ChatInput', () => ({
  __esModule: true,
  default: (props: ComponentProps<typeof ChatInput>) => {
    composerProps = props
    useImperativeHandle(
      props.ref,
      () => ({ addFiles: vi.fn(), focus: vi.fn(), recall: recallComposer }),
      [],
    )
    return (
      <div
        data-testid="composer"
        data-disabled={String(!!props.disabled)}
        data-edits-last={String(!!props.onEditLastMessage)}
      >
        {props.activity}
      </div>
    )
  },
}))

vi.mock('../../components/Markdown', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMarkdownReady: () => markdown.ready,
}))

vi.mock('./ChatActivity', () => ({
  __esModule: true,
  default: () => <span data-testid="chat-activity" />,
}))

const ask: Message = { id: 'u1', role: 'user', content: 'stop it', parentId: 'root' }
const reply: Message = { id: 'a1', role: 'assistant', content: 'done', parentId: 'u1' }

let restoreVisibility: () => void
beforeAll(() => {
  restoreVisibility = mockCheckVisibility()
})
afterAll(() => restoreVisibility())

beforeEach(() => {
  markdown.ready = true
  chat.isStreaming = false
  chat.stopStreaming.mockReset()
  sendList.mockReset()
  recallComposer.mockReset()
  listProps = undefined
  composerProps = undefined
})

function pressEscape(target: Element | Window = window) {
  fireEvent.keyDown(target, { key: 'Escape' })
}

describe('SessionView', () => {
  // Shown before the renderer loads, the replies would read as raw text, then reflow.
  it('holds the transcript back until the markdown renderer is ready, with the composer usable', () => {
    markdown.ready = false
    const queued: Message = { id: 'q1', role: 'user', content: 'and then', parentId: 'a1' }
    const view = () => (
      <SessionView
        sessionKey="s1"
        messages={[ask, reply]}
        streamingMessage={null}
        queuedMessages={[queued]}
        onSend={vi.fn()}
      />
    )
    const { rerender } = render(view())

    expect(listProps).toMatchObject({
      messages: [],
      allMessages: [],
      streamingMessage: null,
      queuedMessages: [],
    })
    expect(screen.getByTestId('composer')).toHaveAttribute('data-disabled', 'false')

    markdown.ready = true
    rerender(view())

    expect(listProps).toMatchObject({
      messages: [ask, reply],
      allMessages: [ask, reply],
      queuedMessages: [queued],
    })
  })

  it('offers no drop over the view while a composer whose host takes the files is held', () => {
    const view = (disabled: boolean) => (
      <SessionView
        sessionKey="s1"
        messages={[ask]}
        onSend={vi.fn()}
        dropFiles
        composer={{ disabled, files: { onAdd: vi.fn() } }}
      />
    )
    const drag = () =>
      fireEvent.dragEnter(screen.getByTestId('list'), { dataTransfer: { types: ['Files'] } })
    const { rerender } = render(view(true))

    drag()
    expect(screen.queryByText('Drop files here')).not.toBeInTheDocument()

    rerender(view(false))
    expect(screen.getByText('Drop files here')).toBeInTheDocument()
  })

  it("shows the working line above the composer for the chat provider's reply, in place of the list's indicator", () => {
    chat.isStreaming = true
    render(<SessionView sessionKey="s1" messages={[ask]} onSend={vi.fn()} />)

    expect(screen.getByTestId('composer')).toContainElement(screen.getByTestId('chat-activity'))
    expect(listProps?.workingIndicator).toBe(false)
  })

  it('leaves the working line of a turn the host runs to the host', () => {
    render(
      <SessionView
        sessionKey="s1"
        messages={[ask]}
        onSend={vi.fn()}
        turn={{ running: true, onStop: vi.fn() }}
        composer={{ activity: <span data-testid="host-activity" /> }}
      />,
    )

    expect(screen.getByTestId('host-activity')).toBeInTheDocument()
    expect(screen.queryByTestId('chat-activity')).not.toBeInTheDocument()
  })

  it('stops a turn the host runs with Escape while it runs', () => {
    const onStop = vi.fn()
    const { rerender } = render(
      <SessionView
        sessionKey="s1"
        messages={[ask]}
        onSend={vi.fn()}
        turn={{ running: true, onStop }}
      />,
    )
    pressEscape()
    expect(onStop).toHaveBeenCalledTimes(1)

    rerender(
      <SessionView
        sessionKey="s1"
        messages={[ask]}
        onSend={vi.fn()}
        turn={{ running: false, onStop }}
      />,
    )
    pressEscape()
    expect(onStop).toHaveBeenCalledTimes(1)
  })

  it.each<[string, (view: RefObject<SessionViewHandle | null>) => unknown]>([
    ['Escape', () => pressEscape()],
    ['the composer’s Stop', () => composerProps?.turn?.onStop()],
    ['the host’s own Stop', (view) => view.current?.stop()],
  ])(
    'hands what waits back to the composer before %s stops the turn, as a terminal does',
    async (_how, stopIt) => {
      let taken = () => {}
      recallComposer.mockImplementation(() => new Promise<void>((resolve) => (taken = resolve)))
      const onStop = vi.fn()
      const view = createRef<SessionViewHandle>()
      render(
        <SessionView
          ref={view}
          sessionKey="s1"
          messages={[ask]}
          onSend={vi.fn()}
          turn={{ running: true, onStop }}
          composer={{ recall: { available: true, take: vi.fn() } }}
        />,
      )
      act(() => {
        stopIt(view)
      })
      expect(recallComposer).toHaveBeenCalledTimes(1)
      expect(onStop).not.toHaveBeenCalled()
      await act(async () => taken())
      expect(onStop).toHaveBeenCalledTimes(1)
    },
  )

  it('takes back what waits when the host asks, as ↑ does, without stopping the turn', async () => {
    const onStop = vi.fn()
    const view = createRef<SessionViewHandle>()
    render(
      <SessionView
        ref={view}
        sessionKey="s1"
        messages={[ask]}
        onSend={vi.fn()}
        turn={{ running: false, onStop }}
        composer={{ recall: { available: true, take: vi.fn() } }}
      />,
    )
    recallComposer.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    let took: boolean[] = []
    await act(async () => {
      took = [
        (await view.current?.recall()) ?? true,
        (await view.current?.recall({ ifEmpty: true })) ?? true,
      ]
    })
    expect(recallComposer.mock.calls).toEqual([
      [{ focus: false, ifEmpty: false }],
      [{ focus: false, ifEmpty: true }],
    ])
    expect(took).toEqual([true, false])
    expect(onStop).not.toHaveBeenCalled()
  })

  it('stops at once when nothing waits to be taken back', () => {
    const onStop = vi.fn()
    render(
      <SessionView
        sessionKey="s1"
        messages={[ask]}
        onSend={vi.fn()}
        turn={{ running: true, onStop }}
        composer={{ recall: { available: false, take: vi.fn() } }}
      />,
    )
    pressEscape()
    expect(recallComposer).not.toHaveBeenCalled()
    expect(onStop).toHaveBeenCalledTimes(1)
  })

  it("stops the chat provider's reply with Escape when the host runs no turn", () => {
    chat.isStreaming = true
    render(<SessionView sessionKey="s1" messages={[ask]} onSend={vi.fn()} />)
    pressEscape()
    expect(chat.stopStreaming).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['loaded', false],
    ['loading', true],
  ])(
    'leaves Escape to the page that shows while the host keeps the view mounted and hidden, %s',
    (_, loading) => {
      const onStop = vi.fn()
      const view = (style: CSSProperties) => (
        <div style={style}>
          <SessionView
            sessionKey="s1"
            messages={[ask]}
            onSend={vi.fn()}
            loading={loading}
            turn={{ running: true, onStop }}
          />
        </div>
      )
      const { rerender } = render(view({ display: 'none' }))
      pressEscape()
      rerender(view({ visibility: 'hidden' }))
      pressEscape()
      expect(onStop).not.toHaveBeenCalled()

      rerender(view({}))
      pressEscape()
      expect(onStop).toHaveBeenCalledTimes(1)
    },
  )

  // The page's own Escape handler can show the view again before this one runs.
  it('leaves Escape to the page when the page shows the view again on that Escape', () => {
    const onStop = vi.fn()
    render(
      <div data-testid="frame" style={{ visibility: 'hidden' }}>
        <SessionView
          sessionKey="s1"
          messages={[ask]}
          onSend={vi.fn()}
          turn={{ running: true, onStop }}
        />
      </div>,
    )
    const frame = screen.getByTestId('frame')
    const showChat = () => {
      frame.style.visibility = ''
    }
    document.addEventListener('keydown', showChat)
    pressEscape(document.body)
    document.removeEventListener('keydown', showChat)
    expect(onStop).not.toHaveBeenCalled()
  })

  it('leaves Escape to an open dialog', () => {
    const onStop = vi.fn()
    render(
      <>
        <div role="dialog">
          <button type="button">close</button>
        </div>
        <SessionView
          sessionKey="s1"
          messages={[ask]}
          onSend={vi.fn()}
          turn={{ running: true, onStop }}
        />
      </>,
    )
    pressEscape(screen.getByRole('button', { name: 'close' }))
    expect(onStop).not.toHaveBeenCalled()
  })

  it('resends an edited user message through onEdit with the message it edits', () => {
    const onEdit = vi.fn()
    render(<SessionView sessionKey="s1" messages={[ask, reply]} onSend={vi.fn()} onEdit={onEdit} />)
    act(() => listProps?.onEditMessage?.('u1'))
    expect(listProps?.editingMessageId).toBe('u1')

    act(() => listProps?.onSaveEdit?.('u1', 'stop it now'))

    expect(onEdit).toHaveBeenCalledWith(ask, 'stop it now')
    expect(listProps?.editingMessageId).toBeNull()
  })

  it('returns the list to the latest message before it sends, and hands back what the host answers', () => {
    const order: string[] = []
    sendList.mockImplementation(() => order.push('jump'))
    const onSend = vi.fn(() => {
      order.push('send')
      return false
    })
    render(<SessionView sessionKey="s1" messages={[ask, reply]} onSend={onSend} />)

    const answer = composerProps?.onSend('hello again')

    expect(order).toEqual(['jump', 'send'])
    expect(onSend).toHaveBeenCalledWith('hello again')
    expect(answer).toBe(false)
  })

  it('leaves the list where it is for a send the host says adds nothing to the transcript', () => {
    const onSend = vi.fn()
    render(
      <SessionView
        sessionKey="s1"
        messages={[ask, reply]}
        onSend={onSend}
        addsToTranscript={(content) => content !== '/model'}
      />,
    )

    composerProps?.onSend('/model')
    expect(sendList).not.toHaveBeenCalled()
    expect(onSend).toHaveBeenCalledWith('/model')

    composerProps?.onSend('hello again')
    expect(sendList).toHaveBeenCalledTimes(1)
  })

  it('offers no editing without onEdit', () => {
    render(<SessionView sessionKey="s1" messages={[ask]} onSend={vi.fn()} />)
    expect(listProps?.onEditMessage).toBeUndefined()
    expect(screen.getByTestId('composer')).toHaveAttribute('data-edits-last', 'false')
  })

  it("edits the queue through the composer's take-back when the composer has one", () => {
    const recall = { available: true, take: vi.fn() }
    const { rerender } = render(
      <SessionView sessionKey="s1" messages={[ask]} onSend={vi.fn()} composer={{ recall }} />,
    )
    act(() => listProps?.onEditQueued?.())
    expect(recallComposer).toHaveBeenCalledTimes(1)

    rerender(<SessionView sessionKey="s1" messages={[ask]} onSend={vi.fn()} />)
    expect(listProps?.onEditQueued).toBeUndefined()
  })

  it('shows an error in place of the transcript and keeps the composer', () => {
    render(
      <SessionView
        sessionKey="s1"
        messages={[]}
        onSend={vi.fn()}
        error={<p>Could not load the transcript</p>}
      />,
    )
    expect(screen.getByText('Could not load the transcript')).toBeInTheDocument()
    expect(screen.queryByTestId('list')).not.toBeInTheDocument()
    expect(screen.getByTestId('composer')).toBeInTheDocument()
  })

  it('disables the composer while the first messages load', () => {
    render(<SessionView sessionKey="s1" messages={[]} onSend={vi.fn()} loading />)
    expect(screen.queryByTestId('list')).not.toBeInTheDocument()
    expect(screen.getByTestId('composer')).toHaveAttribute('data-disabled', 'true')
  })
})
