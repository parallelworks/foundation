// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createRef, forwardRef, type ReactElement, useImperativeHandle } from 'react'
import { ChatConfigProvider, resolveChatConfig } from '../core/config'
import type { PasteUploadResult } from '../core/pasteCards'
import { storyEmojiShortcodes } from '../stories/harness'
import type { Attachment } from './AttachmentUpload'
import ChatInput, { type ChatInputHandle, type RecalledMessage } from './ChatInput'
import { DRAFT_MAX_LENGTH, DRAFT_TTL_MS, readDraft, sweepDrafts } from './chatDraft'
import {
  appendHistory,
  HISTORY_MAX_CHARS,
  HISTORY_MAX_ENTRIES,
  mergeHistory,
  readHistory,
} from './chatHistory'
import type { SlashArgumentCompletion } from './SlashMenu'

const addFilesMock = vi.fn()
const uploadProps: {
  current?: { attachments: Attachment[]; onAttachmentsChange: (next: Attachment[]) => void }
} = {}
vi.mock('./AttachmentUpload', () => ({
  __esModule: true,
  default: forwardRef(function AttachmentUploadMock(
    props: NonNullable<typeof uploadProps.current>,
    ref,
  ) {
    uploadProps.current = props
    useImperativeHandle(ref, () => ({ addFiles: addFilesMock }))
    return <div data-testid="attachment-upload" />
  }),
}))

vi.mock('./ComposerChrome', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./ComposerChrome')>()),
  ComposerControls: () => null,
}))

vi.mock('./DragOverlay', () => ({
  __esModule: true,
  default: () => null,
}))

const chatState = {
  adapter: { attachments: {} as object | undefined },
  isStreaming: false,
  stopStreaming: vi.fn(),
  queuedMessages: [] as unknown[],
  flushQueuedMessages: vi.fn(),
  isSelectedModelAvailable: true,
  tools: [] as unknown[],
  enabledToolIds: [] as string[],
  setToolEnabled: vi.fn(),
  consumeInputFocus: vi.fn((_conversationId?: string) => false),
}

vi.mock('../core/ChatProvider', () => ({
  useChat: () => chatState,
  useHasChatTools: () => false,
}))

const storage = new Map<string, string>()
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, String(v)),
    removeItem: (k: string) => storage.delete(k),
    clear: () => storage.clear(),
    key: (i: number) => [...storage.keys()][i] ?? null,
    get length() {
      return storage.size
    },
  },
})

const tabStorage = new Map<string, string>()
Object.defineProperty(window, 'sessionStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => tabStorage.get(k) ?? null,
    setItem: (k: string, v: string) => tabStorage.set(k, String(v)),
    removeItem: (k: string) => tabStorage.delete(k),
  },
})

const textarea = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask anything' })

beforeEach(() => {
  storage.clear()
  tabStorage.clear()
  addFilesMock.mockClear()
  chatState.adapter.attachments = {}
  chatState.isSelectedModelAvailable = true
  chatState.consumeInputFocus = vi.fn((_conversationId?: string) => false)
})

const pasteFiles = (files: File[]) => fireEvent.paste(textarea(), { clipboardData: { files } })

describe('ChatInput drafts', () => {
  it('persists the draft per conversation and restores it', () => {
    const { unmount } = render(<ChatInput onSend={vi.fn()} conversationId="c1" />)
    fireEvent.change(textarea(), { target: { value: 'half-typed thought' } })
    expect(JSON.parse(storage.get('aiChatDraft:c1') ?? '').text).toBe('half-typed thought')
    unmount()

    render(<ChatInput onSend={vi.fn()} conversationId="c1" />)
    expect(textarea().value).toBe('half-typed thought')
  })

  it('keeps drafts separate across conversations', () => {
    storage.set('aiChatDraft:c1', 'first')
    storage.set('aiChatDraft:c2', 'second')
    const { rerender } = render(<ChatInput onSend={vi.fn()} conversationId="c1" />)
    expect(textarea().value).toBe('first')
    rerender(<ChatInput onSend={vi.fn()} conversationId="c2" />)
    expect(textarea().value).toBe('second')
  })

  it('clears the draft on send', () => {
    const onSend = vi.fn()
    render(<ChatInput onSend={onSend} conversationId="c1" />)
    fireEvent.change(textarea(), { target: { value: 'ship it' } })
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(onSend).toHaveBeenCalledWith('ship it', undefined, undefined)
    expect(storage.has('aiChatDraft:c1')).toBe(false)
    expect(textarea().value).toBe('')
  })

  it('lets a host read what is typed until it is sent', () => {
    render(<ChatInput onSend={vi.fn()} conversationId="c1" />)
    fireEvent.change(textarea(), { target: { value: 'half-typed thought' } })
    expect(readDraft('c1')).toBe('half-typed thought')
    expect(readDraft('c2')).toBe('')
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(readDraft('c1')).toBe('')
  })

  it('ignores a draft older than its lifetime', () => {
    storage.set(
      'aiChatDraft:c1',
      JSON.stringify({ text: 'stale', savedAt: Date.now() - DRAFT_TTL_MS - 1 }),
    )
    render(<ChatInput onSend={vi.fn()} conversationId="c1" />)
    expect(textarea().value).toBe('')
  })

  it('sweeps expired drafts and dates ones stored without an age', () => {
    const now = Date.now()
    storage.set(
      'aiChatDraft:old',
      JSON.stringify({ text: 'stale', savedAt: now - DRAFT_TTL_MS - 1 }),
    )
    storage.set('aiChatDraft:fresh', JSON.stringify({ text: 'fresh', savedAt: now - 1000 }))
    storage.set('aiChatDraft:legacy', 'bare text')
    storage.set('otherKey', 'untouched')

    sweepDrafts(now)
    expect(storage.has('aiChatDraft:old')).toBe(false)
    expect(JSON.parse(storage.get('aiChatDraft:fresh') ?? '').text).toBe('fresh')
    expect(JSON.parse(storage.get('aiChatDraft:legacy') ?? '')).toEqual({
      text: 'bare text',
      savedAt: now,
    })
    expect(storage.get('otherKey')).toBe('untouched')

    sweepDrafts(now + DRAFT_TTL_MS + 1)
    expect(storage.has('aiChatDraft:legacy')).toBe(false)
  })

  it('does not persist oversized drafts', () => {
    render(<ChatInput onSend={vi.fn()} conversationId="c1" />)
    fireEvent.change(textarea(), { target: { value: 'x'.repeat(10_001) } })
    expect(storage.has('aiChatDraft:c1')).toBe(false)
  })
})

describe('ChatInput focus handoff', () => {
  it('leaves focus alone when no send handed it over', () => {
    render(<ChatInput onSend={vi.fn()} conversationId="c1" />)
    expect(textarea()).not.toHaveFocus()
  })

  it('takes the focus a send handed over once it is enabled', () => {
    chatState.consumeInputFocus = vi.fn((id?: string) => id === 'c1')
    const { rerender } = render(<ChatInput onSend={vi.fn()} conversationId="c1" disabled />)
    expect(chatState.consumeInputFocus).not.toHaveBeenCalled()

    rerender(<ChatInput onSend={vi.fn()} conversationId="c1" />)
    expect(textarea()).toHaveFocus()
  })

  // jsdom keeps focus on a box it disables, where a browser moves it to the body.
  const dropFocusToBody = () => {
    const spare = document.createElement('input')
    document.body.append(spare)
    spare.focus()
    spare.remove()
  }

  it('takes focus back when a lock lifts while it was being typed in', () => {
    const { rerender } = render(<ChatInput onSend={vi.fn()} conversationId="c1" />)
    textarea().focus()

    rerender(<ChatInput onSend={vi.fn()} conversationId="c1" disabled />)
    dropFocusToBody()
    expect(document.activeElement).toBe(document.body)
    rerender(<ChatInput onSend={vi.fn()} conversationId="c1" />)

    expect(textarea()).toHaveFocus()
  })

  it('leaves focus where the reader moved it while locked', () => {
    const { rerender } = render(
      <>
        <ChatInput onSend={vi.fn()} conversationId="c1" />
        <button type="button">elsewhere</button>
      </>,
    )
    textarea().focus()

    rerender(
      <>
        <ChatInput onSend={vi.fn()} conversationId="c1" disabled />
        <button type="button">elsewhere</button>
      </>,
    )
    screen.getByRole('button', { name: 'elsewhere' }).focus()
    rerender(
      <>
        <ChatInput onSend={vi.fn()} conversationId="c1" />
        <button type="button">elsewhere</button>
      </>,
    )

    expect(screen.getByRole('button', { name: 'elsewhere' })).toHaveFocus()
  })

  it('stays unfocused after a lock when it was not focused before', () => {
    const { rerender } = render(<ChatInput onSend={vi.fn()} conversationId="c1" />)

    rerender(<ChatInput onSend={vi.fn()} conversationId="c1" disabled />)
    rerender(<ChatInput onSend={vi.fn()} conversationId="c1" />)

    expect(textarea()).not.toHaveFocus()
  })
})

describe('ChatInput model availability', () => {
  it('will not send while the selected model is not available', () => {
    chatState.isSelectedModelAvailable = false
    const onSend = vi.fn()
    render(<ChatInput onSend={onSend} conversationId="c1" />)

    fireEvent.change(textarea(), { target: { value: 'are you still there' } })
    fireEvent.keyDown(textarea(), { key: 'Enter' })

    expect(onSend).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Send message (Enter)')).toBeDisabled()
  })
})

describe('ChatInput paste-to-attach', () => {
  const file = new File(['x'], 'shot.png', { type: 'image/png' })

  it('routes pasted files into the attachment upload', async () => {
    render(<ChatInput onSend={vi.fn()} conversationId="c1" />)
    pasteFiles([file])
    await vi.waitFor(() => expect(addFilesMock).toHaveBeenCalledWith([file]))
    expect(screen.getByTestId('attachment-upload')).toBeInTheDocument()
  })

  it('leaves text pastes alone', () => {
    render(<ChatInput onSend={vi.fn()} conversationId="c1" />)
    pasteFiles([])
    expect(addFilesMock).not.toHaveBeenCalled()
  })

  it('ignores file pastes when attachments are unavailable', () => {
    chatState.adapter.attachments = undefined
    render(<ChatInput onSend={vi.fn()} conversationId="c1" />)
    pasteFiles([file])
    expect(addFilesMock).not.toHaveBeenCalled()
  })
})

describe('ChatInput with files the host takes', () => {
  const file = new File(['x'], 'shot.png', { type: 'image/png' })

  function renderHost(disabled = false) {
    const onAdd = vi.fn()
    const ref = createRef<ChatInputHandle>()
    const { container } = render(
      <ChatInput
        ref={ref}
        onSend={vi.fn()}
        conversationId="c1"
        disabled={disabled}
        files={{ accept: 'image/png,image/jpeg', onAdd }}
      />,
    )
    const picker = container.querySelector<HTMLInputElement>('input[type="file"]')
    if (!picker) {
      throw new Error('no file picker')
    }
    return { onAdd, ref, picker }
  }

  const drop = (files: File[]) =>
    fireEvent.drop(textarea(), { dataTransfer: { files, types: ['Files'] } })

  it('opens the picker from the + and hands what is picked to the host', () => {
    const { onAdd, picker } = renderHost()
    const click = vi.spyOn(picker, 'click')

    fireEvent.click(screen.getByRole('button', { name: 'Attach files' }))
    expect(click).toHaveBeenCalled()
    expect(picker).toHaveAttribute('accept', 'image/png,image/jpeg')

    fireEvent.change(picker, { target: { files: [file] } })
    expect(onAdd).toHaveBeenCalledWith([file])
    expect(screen.queryByTestId('attachment-upload')).toBeNull()
  })

  it('hands dropped and pasted files to the host instead of uploading them', () => {
    const { onAdd } = renderHost()

    drop([file])
    pasteFiles([file])

    expect(onAdd).toHaveBeenCalledTimes(2)
    expect(onAdd).toHaveBeenNthCalledWith(1, [file])
    expect(onAdd).toHaveBeenNthCalledWith(2, [file])
    expect(addFilesMock).not.toHaveBeenCalled()
  })

  it('leaves text dragged into the box to the browser', () => {
    const { onAdd } = renderHost()

    const dropped = fireEvent.drop(textarea(), {
      dataTransfer: { files: [], types: ['text/plain'] },
    })

    expect(dropped).toBe(true)
    expect(onAdd).not.toHaveBeenCalled()
  })

  it('hands files added through its handle to the host', () => {
    const { onAdd, ref } = renderHost()
    act(() => ref.current?.addFiles([file]))
    expect(onAdd).toHaveBeenCalledWith([file])
  })

  it('takes no files while the host holds the box', () => {
    const { onAdd, ref } = renderHost(true)

    expect(screen.getByRole('button', { name: 'Attach files' })).toBeDisabled()
    drop([file])
    act(() => ref.current?.addFiles([file]))

    expect(onAdd).not.toHaveBeenCalled()
  })
})

describe('ChatInput with a host-driven turn', () => {
  const stopButton = () => screen.queryByRole('button', { name: /stop/i })

  it('offers Stop for the host turn and never touches the provider stream', () => {
    chatState.isStreaming = true
    const onStop = vi.fn()
    const { rerender } = render(
      <ChatInput onSend={vi.fn()} turn={{ running: false, onStop }} disabled />,
    )
    expect(stopButton()).toBeNull()

    rerender(<ChatInput onSend={vi.fn()} turn={{ running: true, onStop }} disabled />)
    fireEvent.click(stopButton()!)
    expect(onStop).toHaveBeenCalledTimes(1)
    expect(chatState.stopStreaming).not.toHaveBeenCalled()

    rerender(<ChatInput onSend={vi.fn()} turn={{ running: true, onStop, stopping: true }} />)
    expect(stopButton()).toBeDisabled()
    chatState.isStreaming = false
  })

  it("leaves the provider's queue to the provider's own composer", () => {
    chatState.queuedMessages = ['held']
    render(<ChatInput onSend={vi.fn()} turn={{ running: false, onStop: vi.fn() }} />)
    fireEvent.click(screen.getByRole('button', { name: /send/i }))
    expect(chatState.flushQueuedMessages).not.toHaveBeenCalled()
    chatState.queuedMessages = []
  })
})

describe('ChatInput slash commands', () => {
  const commands = [
    { name: 'status', description: 'Show session status' },
    { name: 'stats' },
    { name: 'model', description: 'Show or change the current model' },
  ]
  const slash = (onOpen = vi.fn()) => ({
    commands,
    label: 'Commands',
    onOpen,
  })
  const options = () => screen.queryAllByRole('option')

  it('lists commands matching what is typed after the slash', () => {
    const onOpen = vi.fn()
    render(<ChatInput onSend={vi.fn()} slash={slash(onOpen)} />)
    expect(screen.queryByRole('listbox')).toBeNull()
    fireEvent.change(textarea(), { target: { value: '/st' } })
    expect(onOpen).toHaveBeenCalled()
    expect(options().map((o) => o.textContent)).toEqual(['/statusShow session status', '/stats'])
  })

  it('picks with the arrow keys and Enter instead of sending', () => {
    const onSend = vi.fn()
    render(<ChatInput onSend={onSend} slash={slash()} />)
    fireEvent.change(textarea(), { target: { value: '/st' } })
    fireEvent.keyDown(textarea(), { key: 'ArrowDown' })
    expect(options()[1]).toHaveAttribute('aria-selected', 'true')
    // Focus stays in the textarea, which names the active option and its list.
    expect(textarea()).toHaveAttribute('aria-activedescendant', options()[1]?.id)
    expect(textarea()).toHaveAttribute('aria-controls', screen.getByRole('listbox').id)
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(onSend).not.toHaveBeenCalled()
    expect(textarea().value).toBe('/stats ')
    expect(screen.queryByRole('listbox')).toBeNull()

    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(onSend).toHaveBeenCalledWith('/stats', undefined, undefined)
  })

  it('keeps a fully typed command listed, and Enter sends it', () => {
    const onSend = vi.fn()
    render(<ChatInput onSend={onSend} slash={slash()} />)
    fireEvent.change(textarea(), { target: { value: '/model' } })
    expect(options().map((o) => o.textContent)).toEqual(['/modelShow or change the current model'])

    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(onSend).toHaveBeenCalledWith('/model', undefined, undefined)
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('completes a fully typed command with Tab, ready for its arguments', () => {
    const onSend = vi.fn()
    render(<ChatInput onSend={onSend} slash={slash()} />)
    fireEvent.change(textarea(), { target: { value: '/model' } })
    fireEvent.keyDown(textarea(), { key: 'Tab' })
    expect(onSend).not.toHaveBeenCalled()
    expect(textarea().value).toBe('/model ')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('still completes a whole name that begins a longer one', () => {
    const onSend = vi.fn()
    render(
      <ChatInput
        onSend={onSend}
        slash={{ commands: [{ name: 'plan' }, { name: 'plan-review' }], label: 'Commands' }}
      />,
    )
    fireEvent.change(textarea(), { target: { value: '/plan' } })
    fireEvent.keyDown(textarea(), { key: 'ArrowDown' })
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(onSend).not.toHaveBeenCalled()
    expect(textarea().value).toBe('/plan-review ')
  })

  it('closes on Escape until the text changes, and Enter then sends', () => {
    const onSend = vi.fn()
    render(<ChatInput onSend={onSend} slash={slash()} />)
    fireEvent.change(textarea(), { target: { value: '/m' } })
    fireEvent.keyDown(textarea(), { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()

    fireEvent.change(textarea(), { target: { value: '/model' } })
    expect(screen.queryByRole('listbox')).not.toBeNull()
    fireEvent.keyDown(textarea(), { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(onSend).toHaveBeenCalledWith('/model', undefined, undefined)
  })

  it('lists commands for a slash typed after other text', () => {
    const onOpen = vi.fn()
    render(<ChatInput onSend={vi.fn()} slash={slash(onOpen)} />)
    typeInBox('first check /st')
    expect(onOpen).toHaveBeenCalled()
    expect(options().map((o) => o.textContent)).toEqual(['/statusShow session status', '/stats'])
  })

  it('puts the picked command in place of what was typed, keeping the text around it', () => {
    const onSend = vi.fn()
    render(<ChatInput onSend={onSend} slash={slash()} />)
    typeInBox('run /mo first')
    textarea().setSelectionRange('run /mo'.length, 'run /mo'.length)
    fireEvent.select(textarea())
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(onSend).not.toHaveBeenCalled()
    expect(textarea().value).toBe('run /model first')
    expect(textarea().selectionStart).toBe('run /model'.length)
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('opens nothing for a slash inside a word, a path, or a word being edited', () => {
    render(<ChatInput onSend={vi.fn()} slash={slash()} />)
    for (const value of ['and/st', 'see /etc/st']) {
      typeInBox(value)
      expect(screen.queryByRole('listbox')).toBeNull()
    }
    typeInBox('run /status')
    textarea().setSelectionRange('run /st'.length, 'run /st'.length)
    fireEvent.select(textarea())
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('opens nothing for a slash in a shell command, where it starts a path', () => {
    render(<ChatInput onSend={vi.fn()} slash={slash()} shell />)
    typeKeys('!ls /st', () => screen.getByRole('textbox') as HTMLTextAreaElement)
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  describe('arguments', () => {
    const withHints = {
      commands: [
        { name: 'goal', description: 'Set a goal', argumentHint: '[condition|pause|resume]' },
        { name: 'goals', description: 'List goals' },
      ],
      label: 'Commands',
    }
    const hint = () => screen.queryByTestId('slash-argument-hint')

    function renderCompletions() {
      const onSend = vi.fn()
      const onArgumentChange = vi.fn()
      const accept = vi.fn<SlashArgumentCompletion['accept']>()
      const completeArguments = (input: string) => {
        if (!input.startsWith('/goal ')) {
          return undefined
        }
        const prefix = input.slice('/goal '.length).trim()
        const matches = ['pause', 'resume']
          .filter((value) => value.startsWith(prefix))
          .map((value) => ({ name: `goal ${value}` }))
        return { matches, loading: false, accept }
      }
      const slash = { ...withHints, completeArguments, onArgumentChange }
      const props = { onSend, slash, conversationId: 'c1', history: { name: 'h' } }
      const { rerender } = render(<ChatInput {...props} />)
      return { onSend, accept, onArgumentChange, props, rerender }
    }

    it('reports the active command without a completion provider', () => {
      const onArgumentChange = vi.fn()
      render(<ChatInput onSend={vi.fn()} slash={{ ...withHints, onArgumentChange }} />)
      typeInBox('/goal p')
      expect(onArgumentChange).toHaveBeenCalledExactlyOnceWith('goal')
      expect(hint()).toHaveTextContent('[condition|pause|resume]')
      typeInBox('')
      expect(onArgumentChange).toHaveBeenLastCalledWith(undefined)
    })

    it('sends and records the accepted text on Enter and restores that text on failure', async () => {
      const { onSend, accept } = renderCompletions()
      accept.mockReturnValue({ kind: 'submit', text: '/goal pause' })
      onSend.mockResolvedValue(false)
      typeInBox('/goal p')
      pressEnter()
      expect(accept).toHaveBeenCalledExactlyOnceWith('Enter', undefined)
      expect(onSend).toHaveBeenCalledExactlyOnceWith('/goal pause', undefined, undefined)
      expect(readHistory('h')).toEqual(['/goal pause'])
      expect(textarea().value).toBe('')
      await act(async () => {})
      expect(textarea().value).toBe('/goal pause')
      expect(readDraft('c1')).toBe('/goal pause')
    })

    it('fills without sending on Tab or a click, passing only the clicked name', () => {
      const { onSend, accept } = renderCompletions()
      accept.mockReturnValueOnce({ kind: 'fill', text: '/goal pause ' })
      typeInBox('/goal ')
      expect(fireEvent.keyDown(textarea(), { key: 'Tab' })).toBe(false)
      expect(accept).toHaveBeenCalledWith('Tab', 'goal pause')
      expect(textarea().value).toBe('/goal pause ')
      expect(textarea().selectionStart).toBe('/goal pause '.length)

      accept.mockReturnValueOnce({ kind: 'fill', text: '/goal resume' })
      typeInBox('/goal ')
      fireEvent.click(screen.getByRole('option', { name: /resume/ }))
      expect(accept).toHaveBeenLastCalledWith('Tab', 'goal resume')
      expect(textarea().value).toBe('/goal resume')
      expect(onSend).not.toHaveBeenCalled()
    })

    it('passes the first option on Enter only after navigating to it', () => {
      const { onSend, accept } = renderCompletions()
      typeInBox('/goal ')
      expect(options()[0]).toHaveAttribute('aria-selected', 'true')
      pressEnter()
      expect(accept).toHaveBeenCalledWith('Enter', undefined)
      expect(onSend).toHaveBeenCalledWith('/goal', undefined, undefined)

      typeInBox('/goal ')
      pressDown()
      expect(options()[1]).toHaveAttribute('aria-selected', 'true')
      pressUp()
      accept.mockReturnValue({ kind: 'submit', text: '/goal pause' })
      pressEnter()
      expect(accept).toHaveBeenLastCalledWith('Enter', 'goal pause')
      expect(onSend).toHaveBeenLastCalledWith('/goal pause', undefined, undefined)
    })

    it('does not treat a replacement at the highlighted index as an explicit choice', () => {
      const { accept, props, rerender } = renderCompletions()
      typeInBox('/goal ')
      pressDown()
      const completeArguments = () => ({
        matches: [{ name: 'goal resume' }, { name: 'goal pause' }],
        loading: false,
        accept,
      })
      rerender(<ChatInput {...props} slash={{ ...props.slash, completeArguments }} />)
      pressEnter()
      expect(accept).toHaveBeenCalledExactlyOnceWith('Enter', undefined)
    })

    it('keeps choices loaded when a completed argument no longer produces a menu', () => {
      const { accept, onArgumentChange, props, rerender } = renderCompletions()
      typeInBox('/goal ')
      accept.mockReturnValue({ kind: 'fill', text: '/goal pause ' })
      fireEvent.keyDown(textarea(), { key: 'Tab' })
      rerender(
        <ChatInput {...props} slash={{ ...props.slash, completeArguments: () => undefined }} />,
      )
      expect(screen.queryByRole('listbox')).toBeNull()
      expect(onArgumentChange).toHaveBeenCalledExactlyOnceWith('goal')
    })

    it('resets the highlight and forgets an arrow choice on edit', () => {
      const { accept } = renderCompletions()
      typeInBox('/goal  ')
      pressDown()
      typeInBox('/goal ')
      expect(options()[0]).toHaveAttribute('aria-selected', 'true')
      pressEnter()
      expect(accept).toHaveBeenCalledExactlyOnceWith('Enter', undefined)
    })

    it('fills the hovered argument on Tab', () => {
      const { accept, onSend } = renderCompletions()
      typeInBox('/goal ')
      fireEvent.mouseMove(options()[1]!)
      accept.mockReturnValue({ kind: 'fill', text: '/goal resume ' })
      fireEvent.keyDown(textarea(), { key: 'Tab' })
      expect(accept).toHaveBeenCalledExactlyOnceWith('Tab', 'goal resume')
      expect(textarea().value).toBe('/goal resume ')
      expect(onSend).not.toHaveBeenCalled()
    })

    it('does not submit a hovered argument on Enter', () => {
      const { onSend, accept } = renderCompletions()
      typeInBox('/goal ')
      fireEvent.mouseMove(options()[1]!)
      pressEnter()
      expect(accept).toHaveBeenCalledExactlyOnceWith('Enter', undefined)
      expect(onSend).toHaveBeenCalledWith('/goal', undefined, undefined)
    })

    it('leaves Tab and Enter to the box when no argument matches', () => {
      const { onSend, onArgumentChange } = renderCompletions()
      typeInBox('/goal later')
      expect(onArgumentChange).toHaveBeenLastCalledWith('goal')
      expect(options()).toHaveLength(0)
      expect(fireEvent.keyDown(textarea(), { key: 'Tab' })).toBe(true)
      pressEnter()
      expect(onSend).toHaveBeenCalledWith('/goal later', undefined, undefined)
    })

    it('notifies the host and falls back to the hint on Escape until the next edit', () => {
      const { onArgumentChange } = renderCompletions()
      typeInBox('/goal p')
      expect(onArgumentChange).toHaveBeenLastCalledWith('goal')
      expect(hint()).toBeNull()
      fireEvent.keyDown(textarea(), { key: 'Escape' })
      expect(onArgumentChange).toHaveBeenLastCalledWith(undefined)
      expect(screen.queryByRole('listbox')).toBeNull()
      expect(hint()).toHaveTextContent('[condition|pause|resume]')
      typeInBox('/goal pa')
      expect(onArgumentChange).toHaveBeenLastCalledWith('goal')
      expect(screen.getByRole('option')).toHaveTextContent('pause')
      typeInBox('/goals ')
      expect(onArgumentChange).toHaveBeenLastCalledWith('goals')
      typeInBox('')
      expect(onArgumentChange).toHaveBeenLastCalledWith(undefined)
    })

    it('stops reporting an active argument when the host disables the box', () => {
      const { onArgumentChange, props, rerender } = renderCompletions()
      typeInBox('/goal p')
      expect(onArgumentChange).toHaveBeenLastCalledWith('goal')
      rerender(<ChatInput {...props} disabled />)
      expect(onArgumentChange).toHaveBeenLastCalledWith(undefined)
      expect(screen.queryByRole('listbox')).toBeNull()
    })

    it('only completes with the caret at the end of the argument', () => {
      const { onArgumentChange, accept } = renderCompletions()
      typeInBox('/goal pa')
      expect(screen.getByRole('listbox')).toBeInTheDocument()
      textarea().setSelectionRange('/goal p'.length, '/goal p'.length)
      fireEvent.select(textarea())
      expect(screen.queryByRole('listbox')).toBeNull()
      expect(onArgumentChange).toHaveBeenLastCalledWith(undefined)
      expect(fireEvent.keyDown(textarea(), { key: 'Tab' })).toBe(true)
      expect(accept).not.toHaveBeenCalled()
    })

    it('leaves completion keys to an input method while it composes', () => {
      const { onSend, accept } = renderCompletions()
      typeInBox('/goal p')
      for (const key of ['ArrowDown', 'Tab', 'Enter']) {
        expect(fireEvent.keyDown(textarea(), { key, isComposing: true })).toBe(true)
      }
      expect(accept).not.toHaveBeenCalled()
      expect(onSend).not.toHaveBeenCalled()
    })

    it('shows what a command takes beside its name', () => {
      render(<ChatInput onSend={vi.fn()} slash={withHints} />)
      fireEvent.change(textarea(), { target: { value: '/go' } })
      expect(options().map((o) => o.textContent)).toEqual([
        '/goal [condition|pause|resume]Set a goal',
        '/goalsList goals',
      ])
    })

    it('says what a command takes while its arguments are typed on the first line', () => {
      render(<ChatInput onSend={vi.fn()} slash={withHints} />)
      fireEvent.change(textarea(), { target: { value: '/goal' } })
      fireEvent.keyDown(textarea(), { key: 'Tab' })
      expect(screen.queryByRole('listbox')).toBeNull()
      expect(hint()).toHaveTextContent('/goal [condition|pause|resume]Set a goal')
      expect(textarea()).toHaveAttribute('aria-describedby', hint()?.id)

      fireEvent.change(textarea(), { target: { value: '/goal pa' } })
      expect(hint()).not.toBeNull()
      fireEvent.change(textarea(), { target: { value: '/goal ship it\nthen' } })
      expect(hint()).toBeNull()
      expect(textarea()).not.toHaveAttribute('aria-describedby')
    })

    it('says nothing for a command that takes nothing, an unknown one, or prose', () => {
      render(<ChatInput onSend={vi.fn()} slash={withHints} />)
      for (const value of ['/goals ', '/goalie ', 'about /goal ', '/goal']) {
        fireEvent.change(textarea(), { target: { value } })
        expect(hint()).toBeNull()
      }
    })

    it('leaves Enter to the box, which sends the command', () => {
      const onSend = vi.fn()
      render(<ChatInput onSend={onSend} slash={withHints} />)
      fireEvent.change(textarea(), { target: { value: '/goal pause' } })
      fireEvent.keyDown(textarea(), { key: 'Enter' })
      expect(onSend).toHaveBeenCalledWith('/goal pause', undefined, undefined)
    })

    it('gives way to the menu while a command is typed among the arguments', () => {
      render(<ChatInput onSend={vi.fn()} slash={withHints} />)
      typeInBox('/goal ship /go')
      expect(screen.getByRole('listbox')).toBeInTheDocument()
      expect(hint()).toBeNull()
      typeInBox('/goal ship /go ')
      expect(screen.queryByRole('listbox')).toBeNull()
      expect(hint()).not.toBeNull()
    })
  })

  it('says more commands are coming while the host loads them', () => {
    const { rerender } = render(
      <ChatInput
        onSend={vi.fn()}
        slash={{ ...slash(), commands: [commands[2]!], loading: true }}
      />,
    )
    fireEvent.change(textarea(), { target: { value: '/' } })
    expect(options().map((o) => o.textContent)).toEqual(['/modelShow or change the current model'])
    expect(screen.getByRole('status')).toHaveTextContent('Loading commands…')

    rerender(<ChatInput onSend={vi.fn()} slash={slash()} />)
    expect(options()).toHaveLength(3)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('opens on a name nothing matches yet while loading, and Enter still sends it', () => {
    const onSend = vi.fn()
    render(<ChatInput onSend={onSend} slash={{ commands: [], label: 'Commands', loading: true }} />)
    fireEvent.change(textarea(), { target: { value: '/st' } })
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    expect(options()).toHaveLength(0)
    expect(screen.getByRole('status')).toHaveTextContent('Loading commands…')

    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(onSend).toHaveBeenCalledWith('/st', undefined, undefined)
  })

  it('stays out of the way for prose while loading', () => {
    render(
      <ChatInput onSend={vi.fn()} slash={{ commands: [], label: 'Commands', loading: true }} />,
    )
    fireEvent.change(textarea(), { target: { value: '/status of the build?' } })
    expect(screen.queryByRole('listbox')).toBeNull()
    fireEvent.change(textarea(), { target: { value: 'look at /etc' } })
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('lists what has loaded for a slash after text, and says more are coming', () => {
    render(
      <ChatInput
        onSend={vi.fn()}
        slash={{ ...slash(), commands: [commands[2]!], loading: true }}
      />,
    )
    typeInBox('first /mo')
    expect(options().map((o) => o.textContent)).toEqual(['/modelShow or change the current model'])
    expect(screen.getByRole('status')).toHaveTextContent('Loading commands…')
  })

  it('stays out of the way for a host without commands and for prose', () => {
    const { rerender } = render(<ChatInput onSend={vi.fn()} />)
    fireEvent.change(textarea(), { target: { value: '/st' } })
    expect(screen.queryByRole('listbox')).toBeNull()
    rerender(<ChatInput onSend={vi.fn()} slash={slash()} />)
    fireEvent.change(textarea(), { target: { value: '/status of the build?' } })
    expect(screen.queryByRole('listbox')).toBeNull()
  })
})

describe('ChatInput large pastes', () => {
  const big = 'pasted line\n'.repeat(200)
  const saved = {
    id: 3,
    placeholder: '[Pasted text #3 +200 lines]',
    lines: 200,
    bytes: big.length,
  }
  const pasteText = (text: string) =>
    fireEvent.paste(textarea(), {
      clipboardData: { files: [], getData: () => text },
    })

  it('pastes text that fits inline into the box', () => {
    const upload = vi.fn()
    render(<ChatInput onSend={vi.fn()} pastes={{ inlineMaxBytes: 10_000, upload }} />)
    expect(pasteText(big)).toBe(true)
    expect(upload).not.toHaveBeenCalled()
    expect(screen.queryByTestId('paste-file-card')).toBeNull()
  })

  it('saves a paste too big to send inline and sends it by placeholder', async () => {
    const upload = vi.fn().mockResolvedValue({ paste: saved })
    const onSend = vi.fn()
    render(<ChatInput onSend={onSend} pastes={{ inlineMaxBytes: 1000, upload }} />)
    expect(pasteText(big)).toBe(false)
    expect(upload).toHaveBeenCalledWith(big)
    expect(screen.getByText('Saving…')).toBeInTheDocument()
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(onSend).not.toHaveBeenCalled()

    await screen.findByText('paste-3.txt')
    expect(screen.getByText('200 lines · 2.34 KB')).toBeInTheDocument()
    fireEvent.change(textarea(), { target: { value: 'summarize' } })
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(onSend).toHaveBeenCalledWith(`summarize\n\n${saved.placeholder}`, undefined, undefined, [
      saved,
    ])
    expect(screen.queryByTestId('paste-file-card')).toBeNull()
  })

  it('puts the text in the box when the target cannot store pastes', async () => {
    const upload = vi.fn().mockResolvedValue({ unsupported: true })
    render(<ChatInput onSend={vi.fn()} pastes={{ inlineMaxBytes: 1000, upload }} />)
    pasteText(big)
    await vi.waitFor(() => expect(textarea().value).toBe(big))
    expect(screen.queryByTestId('paste-file-card')).toBeNull()
  })

  it('shows an upload that never reached the machine as failed', async () => {
    const upload = vi.fn().mockRejectedValue(new Error('Failed to fetch'))
    render(<ChatInput onSend={vi.fn()} pastes={{ inlineMaxBytes: 1000, upload }} />)
    pasteText(big)
    expect(await screen.findByText('Failed to fetch')).toBeInTheDocument()
  })

  it('keeps a paste removed while saving out of the box', async () => {
    let answer: (result: PasteUploadResult) => void = () => {}
    const upload = vi.fn(
      () =>
        new Promise<PasteUploadResult>((resolve) => {
          answer = resolve
        }),
    )
    render(<ChatInput onSend={vi.fn()} pastes={{ inlineMaxBytes: 1000, upload }} />)
    pasteText(big)
    fireEvent.click(screen.getByRole('button', { name: 'Remove paste' }))
    await act(async () => answer({ unsupported: true }))
    expect(textarea().value).toBe('')
  })

  it('leaves pastes as text until the limit is known, then cards the big ones', async () => {
    const upload = vi.fn().mockResolvedValue({ paste: saved })
    const { rerender } = render(
      <ChatInput onSend={vi.fn()} pastes={{ inlineMaxBytes: undefined, upload }} />,
    )
    expect(pasteText(big)).toBe(true)
    fireEvent.change(textarea(), { target: { value: big } })
    expect(upload).not.toHaveBeenCalled()

    rerender(<ChatInput onSend={vi.fn()} pastes={{ inlineMaxBytes: 1000, upload }} />)
    expect(textarea().value).toBe('')
    expect(await screen.findByText('paste-3.txt')).toBeInTheDocument()
  })

  // At most 1MiB of text goes inline per message, however it is split.
  const first = 'first\n'.repeat(100_000)
  const second = 'second\n'.repeat(90_000)

  it('cards a paste that would push the message past what goes inline', () => {
    const upload = vi.fn().mockResolvedValue({ paste: saved })
    render(<ChatInput onSend={vi.fn()} pastes={{ inlineMaxBytes: 1 << 20, upload }} />)
    expect(pasteText(first)).toBe(true)
    fireEvent.change(textarea(), { target: { value: first } })
    expect(pasteText(second)).toBe(false)
    expect(upload).toHaveBeenCalledWith(second)
    expect(textarea().value).toBe(first)
  })

  it('cards the latest pastes once the limit is known if together they are too much', async () => {
    const upload = vi.fn().mockResolvedValue({ paste: saved })
    const { rerender } = render(
      <ChatInput onSend={vi.fn()} pastes={{ inlineMaxBytes: undefined, upload }} />,
    )
    pasteText(first)
    pasteText(second)
    fireEvent.change(textarea(), { target: { value: `${first}${second}` } })

    rerender(<ChatInput onSend={vi.fn()} pastes={{ inlineMaxBytes: 1 << 20, upload }} />)
    expect(textarea().value).toBe(first)
    expect(upload).toHaveBeenCalledWith(second)
    expect(await screen.findByText('paste-3.txt')).toBeInTheDocument()
  })

  // What the composer shows must match what the new model will be sent.
  it('moves pastes between the box and cards when the model changes', async () => {
    const upload = vi.fn().mockResolvedValue({ paste: saved })
    const { rerender } = render(
      <ChatInput onSend={vi.fn()} pastes={{ inlineMaxBytes: 10_000, upload }} />,
    )
    pasteText(big)
    fireEvent.change(textarea(), { target: { value: `look: ${big}` } })

    rerender(<ChatInput onSend={vi.fn()} pastes={{ inlineMaxBytes: 1000, upload }} />)
    expect(textarea().value).toBe('look: ')
    expect(upload).toHaveBeenCalledWith(big)
    await screen.findByText('paste-3.txt')

    rerender(<ChatInput onSend={vi.fn()} pastes={{ inlineMaxBytes: 10_000, upload }} />)
    expect(screen.queryByTestId('paste-file-card')).toBeNull()
    expect(textarea().value).toBe(`look: \n\n${big}`)

    // Back to a card as the limit settles again: the saved paste is reused.
    rerender(<ChatInput onSend={vi.fn()} pastes={{ inlineMaxBytes: 1000, upload }} />)
    expect(await screen.findByText('paste-3.txt')).toBeInTheDocument()
    expect(upload).toHaveBeenCalledTimes(1)
  })
})

/** Lays the box out as a browser would: a row is 26px, its padding 18px, and a line holds
 *  `font.lineLength` characters. Words wrap at spaces, and a word too long for its line starts
 *  a line of its own and breaks across as many as it needs. An empty box shows its placeholder.
 *  Counts what the fitting reads. */
function layOut(box: HTMLTextAreaElement, placeholderLines = 1) {
  const holder = box.parentElement as HTMLElement
  const oneRow = 44
  const font = { lineLength: 40 }
  const wrapped = (paragraph: string) => {
    const width = font.lineLength
    let lines = 1
    let used = 0
    for (const [i, word] of paragraph.split(' ').entries()) {
      const start = i === 0 ? used : used + 1
      if (start + word.length <= width) {
        used = start + word.length
      } else if (word !== '') {
        const rows = Math.ceil(word.length / width)
        lines += start > 0 ? rows : rows - 1
        used = word.length - (rows - 1) * width
      }
      // A space past a full line hangs off its end.
    }
    return lines
  }
  const lines = (text: string) => text.split('\n').reduce((n, line) => n + wrapped(line), 0)
  const natural = () => (box.value === '' ? placeholderLines : lines(box.value)) * 26 + 18
  const clientHeight = () =>
    box.style.height === '' || box.style.height === 'auto'
      ? oneRow
      : Number.parseFloat(box.style.height)
  const reads = { scroll: 0, holder: 0 }
  Object.defineProperty(box, 'clientHeight', { configurable: true, get: clientHeight })
  Object.defineProperty(box, 'scrollHeight', {
    configurable: true,
    get: () => {
      reads.scroll++
      return Math.max(natural(), clientHeight())
    },
  })
  Object.defineProperty(holder, 'offsetHeight', {
    configurable: true,
    get: () => {
      reads.holder++
      return clientHeight()
    },
  })
  return {
    reads,
    font,
    shown: clientHeight,
    // What measuring the box afresh from `auto` sizes it to.
    fresh: () => Math.max(natural(), oneRow),
  }
}

describe('ChatInput height', () => {
  it('keeps the height around the box while it is measured, so a transcript it is docked in stays put', () => {
    render(<ChatInput onSend={vi.fn()} />)
    const box = textarea()
    const holder = box.parentElement as HTMLElement
    layOut(box)
    fireEvent.change(box, { target: { value: 'one\ntwo\nthree' } })
    expect(box.style.height).toBe('96px')
    Object.defineProperty(holder, 'offsetHeight', { configurable: true, value: 96 })
    const measured: string[] = []
    Object.defineProperty(box, 'scrollHeight', {
      configurable: true,
      get: () => {
        measured.push(holder.style.minHeight)
        return 70
      },
    })

    fireEvent.change(box, { target: { value: 'one\ntwo' } })

    expect(measured).toEqual(['96px'])
    expect(holder.style.minHeight).toBe('')
    expect(box.style.height).toBe('70px')
  })

  it('sizes the box as measuring it afresh would, whatever the edit', () => {
    render(<ChatInput onSend={vi.fn()} />)
    const box = textarea()
    const layout = layOut(box, 2)
    const long = 'the quick brown fox jumps over the lazy dog, '.repeat(3)
    const edits = [
      't',
      'th',
      long.slice(0, 39),
      long.slice(0, 41),
      long,
      `${long}\n`,
      `${long}\n\n`,
      `${long}\nmore`,
      long,
      long.slice(0, 50),
      `a\n${long.slice(0, 50)}`,
      'replaced in one go',
      '',
      'x',
      `${'y'.repeat(120)}x`,
      `${'y'.repeat(60)}`,
      'z',
      `see ${'x'.repeat(45)}`,
      // A space or a new line inside a word too long for its line lets the word's start back
      // onto the line above, so text put in before the end can take a line away.
      `see ${'x'.repeat(20)} ${'x'.repeat(25)}`,
      `see ${'x'.repeat(45)}`,
      `see ${'x'.repeat(20)}\n${'x'.repeat(25)}`,
    ]
    for (const value of edits) {
      fireEvent.change(box, { target: { value } })
      expect(layout.shown(), JSON.stringify(value)).toBe(layout.fresh())
    }
  })

  it('reads the box once a key while text is only added, and writes nothing until it takes a line', () => {
    render(<ChatInput onSend={vi.fn()} />)
    const box = textarea()
    const layout = layOut(box)
    fireEvent.change(box, { target: { value: 'x'.repeat(41) } })
    expect(box.style.height).toBe('70px')
    let typed = box.value
    for (const key of 'hello there') {
      layout.reads.scroll = 0
      typed += key
      fireEvent.change(box, { target: { value: typed } })
      expect(layout.reads).toEqual({ scroll: 1, holder: 0 })
      expect(box.style.height).toBe('70px')
    }
    typed += 'y'.repeat(30)
    fireEvent.change(box, { target: { value: typed } })
    expect(box.style.height).toBe('96px')
    expect(layout.reads.holder).toBe(0)
  })

  it('reads a box at its one row once a key, even as text is taken out', () => {
    render(<ChatInput onSend={vi.fn()} />)
    const box = textarea()
    const layout = layOut(box)
    for (const value of ['a', 'ab', 'abc', 'ab', 'a', '']) {
      layout.reads.scroll = 0
      fireEvent.change(box, { target: { value } })
      expect(layout.reads).toEqual({ scroll: 1, holder: 0 })
      expect(box.style.height).toBe('')
    }
  })

  it('fits its text again when its width changes', () => {
    let notify: (() => void) | undefined
    const original = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      constructor(cb: () => void) {
        notify = cb
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    try {
      render(<ChatInput onSend={vi.fn()} />)
      const box = textarea()
      let width = 120
      let scrollHeight = 180
      Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => width })
      Object.defineProperty(box, 'scrollHeight', { configurable: true, get: () => scrollHeight })
      // The first measurement happened at jsdom's zero width; a wider box
      // wraps less, so it is measured again.
      width = 600
      scrollHeight = 26
      act(() => notify?.())
      expect(box.style.height).toBe('26px')
      // A change of height alone, such as its own resize, measures nothing.
      scrollHeight = 999
      act(() => notify?.())
      expect(box.style.height).toBe('26px')
    } finally {
      globalThis.ResizeObserver = original
    }
  })

  describe('when a font arrives, which rewraps its text at the same width', () => {
    /** A document's font set whose loads the test starts and finishes. */
    function fontSet(loadingAtMount: boolean) {
      let finish = () => {}
      const fonts = Object.assign(new EventTarget(), {
        status: 'loaded',
        ready: Promise.resolve(),
        startLoading() {
          fonts.status = 'loading'
          fonts.ready = new Promise<void>((resolve) => {
            finish = resolve
          })
        },
        async finishLoading() {
          fonts.status = 'loaded'
          finish()
          await fonts.ready
        },
      })
      if (loadingAtMount) {
        fonts.startLoading()
      }
      Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
      return fonts
    }
    afterEach(() => {
      Reflect.deleteProperty(document, 'fonts')
    })

    /** Types a line measured in a wider fallback font, before the box's own arrives. */
    function typeInFallbackFont() {
      const box = textarea()
      const layout = layOut(box)
      layout.font.lineLength = 30
      fireEvent.change(box, { target: { value: `${'word '.repeat(14)}end` } })
      expect(box.style.height).toBe('96px')
      layout.font.lineLength = 40
      return layout
    }

    it('fits its text again once a font loading as it mounted is in', async () => {
      const fonts = fontSet(true)
      render(<ChatInput onSend={vi.fn()} />)
      const layout = typeInFallbackFont()

      await act(() => fonts.finishLoading())

      expect(textarea().style.height).toBe('70px')
      expect(layout.shown()).toBe(layout.fresh())
    })

    it('fits its text again once a font that starts loading later is in', async () => {
      const fonts = fontSet(false)
      render(<ChatInput onSend={vi.fn()} />)
      const layout = typeInFallbackFont()

      fonts.startLoading()
      fonts.dispatchEvent(new Event('loading'))
      await act(() => fonts.finishLoading())

      expect(textarea().style.height).toBe('70px')
      expect(layout.shown()).toBe(layout.fresh())
    })
  })
})

describe('ChatInput tools', () => {
  afterEach(() => {
    chatState.tools = []
  })

  it("leaves the chat's tools out where they do not apply", () => {
    chatState.adapter.attachments = undefined
    chatState.tools = [{ id: 'list_clusters', label: 'Clusters' }]
    const { rerender } = render(<ChatInput onSend={vi.fn()} />)
    expect(screen.getByRole('button', { name: /tools/i })).toBeInTheDocument()

    rerender(<ChatInput onSend={vi.fn()} tools={false} />)
    expect(screen.queryByRole('button', { name: /tools/i })).not.toBeInTheDocument()
  })
})

const typeInBox = (value: string) => fireEvent.change(textarea(), { target: { value } })
const pressEnter = () => fireEvent.keyDown(textarea(), { key: 'Enter' })
const pressUp = (init?: KeyboardEventInit) =>
  fireEvent.keyDown(textarea(), { key: 'ArrowUp', ...init })
const pressDown = () => fireEvent.keyDown(textarea(), { key: 'ArrowDown' })
/** Types at the caret a key at a time, as a person does, unlike typeInBox's one change. */
const typeKeys = (keys: string, box: () => HTMLTextAreaElement = textarea) => {
  for (const key of keys) {
    const el = box()
    const caret = el.selectionStart + key.length
    fireEvent.change(el, {
      target: {
        value: el.value.slice(0, el.selectionStart) + key + el.value.slice(el.selectionEnd),
        selectionStart: caret,
        selectionEnd: caret,
      },
    })
  }
}

describe('ChatInput failed sends', () => {
  it.each([
    ['false', () => false],
    ['a promise of false', () => Promise.resolve(false)],
  ])('puts the text back when the host answers %s', async (_answer, onSend) => {
    render(<ChatInput onSend={onSend} conversationId="c1" />)
    typeInBox("I'm still here")
    pressEnter()
    await vi.waitFor(() => expect(textarea().value).toBe("I'm still here"))
    expect(JSON.parse(storage.get('aiChatDraft:c1') ?? '').text).toBe("I'm still here")
  })

  it('puts the text back and reports the error when the send rejects', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failure = new Error('unreachable')
    render(<ChatInput onSend={() => Promise.reject(failure)} conversationId="c1" />)
    typeInBox('try this')
    pressEnter()
    await vi.waitFor(() => expect(textarea().value).toBe('try this'))
    expect(report).toHaveBeenCalledWith('Failed to send message:', failure)
    report.mockRestore()
  })

  it.each([
    ['nothing', () => undefined],
    ['true', () => true],
    ['a promise of true', () => Promise.resolve(true)],
    ['a value that is not false', () => 0],
  ])('leaves the box empty when the host answers %s', async (_answer, onSend) => {
    render(<ChatInput onSend={onSend} conversationId="c1" />)
    typeInBox('sent')
    pressEnter()
    await act(async () => {})
    expect(textarea().value).toBe('')
    expect(storage.has('aiChatDraft:c1')).toBe(false)
  })

  it('keeps what was typed while the send was out, under the text it puts back', async () => {
    let fail = (_ok: boolean) => {}
    const onSend = () => new Promise<boolean>((resolve) => (fail = resolve))
    render(<ChatInput onSend={onSend} conversationId="c1" />)
    typeInBox('first thought')
    pressEnter()
    typeInBox('second thought')
    await act(async () => fail(false))
    expect(textarea().value).toBe('first thought\n\nsecond thought')
  })

  it('replaces an entry recalled while the send was out', async () => {
    appendHistory('agents', 'older prompt')
    let fail = (_ok: boolean) => {}
    const onSend = () => new Promise<boolean>((resolve) => (fail = resolve))
    render(<ChatInput onSend={onSend} conversationId="c1" history={{ name: 'agents' }} />)
    typeInBox('failed prompt')
    pressEnter()
    pressUp()
    pressUp()
    expect(textarea().value).toBe('older prompt')
    await act(async () => fail(false))
    expect(textarea().value).toBe('failed prompt')
  })

  it('saves the text as the draft of the conversation it was sent from', async () => {
    let fail = (_ok: boolean) => {}
    const onSend = () => new Promise<boolean>((resolve) => (fail = resolve))
    const { rerender } = render(<ChatInput onSend={onSend} conversationId="c1" />)
    typeInBox('for the first conversation')
    pressEnter()
    rerender(<ChatInput onSend={onSend} conversationId="c2" />)
    await act(async () => fail(false))
    expect(textarea().value).toBe('')
    expect(JSON.parse(storage.get('aiChatDraft:c1') ?? '').text).toBe('for the first conversation')
    expect(storage.has('aiChatDraft:c2')).toBe(false)
  })

  it('does not overwrite a draft written in the conversation it was sent from', async () => {
    let fail = (_ok: boolean) => {}
    const onSend = () => new Promise<boolean>((resolve) => (fail = resolve))
    const { rerender } = render(<ChatInput onSend={onSend} conversationId="c1" />)
    typeInBox('sent text')
    pressEnter()
    rerender(<ChatInput onSend={onSend} conversationId="c2" />)
    storage.set('aiChatDraft:c1', JSON.stringify({ text: 'newer draft', savedAt: Date.now() }))
    await act(async () => fail(false))
    expect(JSON.parse(storage.get('aiChatDraft:c1') ?? '').text).toBe('newer draft')
  })

  it('still saves the draft when the box is gone by the time the send fails', async () => {
    let fail = (_ok: boolean) => {}
    const onSend = () => new Promise<boolean>((resolve) => (fail = resolve))
    const { unmount } = render(<ChatInput onSend={onSend} conversationId="c1" />)
    typeInBox('left behind')
    pressEnter()
    unmount()
    await act(async () => fail(false))
    expect(JSON.parse(storage.get('aiChatDraft:c1') ?? '').text).toBe('left behind')
  })

  it('leaves a newer draft alone when the box was replaced while the send was out', async () => {
    let fail = (_ok: boolean) => {}
    const onSend = () => new Promise<boolean>((resolve) => (fail = resolve))
    const { unmount } = render(<ChatInput onSend={onSend} conversationId="c1" />)
    typeInBox('sent text')
    pressEnter()
    unmount()
    render(<ChatInput onSend={onSend} conversationId="c1" />)
    typeInBox('newer draft')
    await act(async () => fail(false))
    expect(JSON.parse(storage.get('aiChatDraft:c1') ?? '').text).toBe('newer draft')
  })

  it('does not bring back text that must not be remembered', async () => {
    const history = { name: 'agents', skip: (text: string) => text.startsWith('/auth') }
    render(<ChatInput onSend={() => false} conversationId="c1" history={history} />)
    typeInBox('/auth secret-token')
    pressEnter()
    await act(async () => {})
    expect(textarea().value).toBe('')
    expect(storage.has('aiChatDraft:c1')).toBe(false)
  })

  it('drops the draft as it starts to hold what must not be remembered', () => {
    const history = { name: 'agents', skip: (text: string) => text.startsWith('/auth') }
    render(<ChatInput onSend={vi.fn()} conversationId="c1" history={history} />)
    typeInBox('/aut')
    expect(storage.has('aiChatDraft:c1')).toBe(true)
    typeInBox('/auth secret-token')
    expect(storage.has('aiChatDraft:c1')).toBe(false)
  })

  it('keeps both when two sends fail before the box renders', async () => {
    const fails: ((ok: boolean) => void)[] = []
    const onSend = () => new Promise<boolean>((resolve) => fails.push(resolve))
    render(<ChatInput onSend={onSend} conversationId="c1" />)
    typeInBox('first')
    pressEnter()
    typeInBox('second')
    pressEnter()
    await act(async () => {
      for (const fail of fails) {
        fail(false)
      }
    })
    expect(textarea().value).toBe('second\n\nfirst')
  })

  it('puts paste cards back so the same paste can be sent again', async () => {
    const saved = { id: 3, name: 'paste-3.txt', placeholder: '[Pasted #3]' }
    const upload = vi.fn().mockResolvedValue({ paste: saved })
    const onSend = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(undefined)
    render(<ChatInput onSend={onSend} pastes={{ inlineMaxBytes: 1000, upload }} />)
    fireEvent.paste(textarea(), {
      clipboardData: { files: [], getData: () => 'x\n'.repeat(1200) },
    })
    await screen.findByText('paste-3.txt')
    typeInBox('summarize')
    pressEnter()
    await screen.findByText('paste-3.txt')
    expect(textarea().value).toBe('summarize')

    pressEnter()
    expect(upload).toHaveBeenCalledTimes(1)
    expect(onSend).toHaveBeenLastCalledWith(
      `summarize\n\n${saved.placeholder}`,
      undefined,
      undefined,
      [saved],
    )
    await act(async () => {})
    expect(screen.queryByText('paste-3.txt')).toBeNull()
  })

  it('puts attachments back with the tray open', async () => {
    const attachment = {
      id: 'a1',
      filename: 'trace.log',
      mimeType: 'text/plain',
      size: 12,
      uploaded: true,
    } as Attachment
    render(<ChatInput onSend={() => Promise.resolve(false)} conversationId="c1" />)
    pasteFiles([new File(['trace'], 'trace.log')])
    act(() => uploadProps.current?.onAttachmentsChange([attachment]))
    typeInBox('see attached')
    pressEnter()
    await vi.waitFor(() => expect(textarea().value).toBe('see attached'))
    expect(screen.getByTestId('attachment-upload')).toBeInTheDocument()
    expect(uploadProps.current?.attachments).toEqual([attachment])
  })

  it('returns focus once the host lets go of the box', async () => {
    let fail = (_ok: boolean) => {}
    const onSend = () => new Promise<boolean>((resolve) => (fail = resolve))
    const { rerender } = render(<ChatInput onSend={onSend} conversationId="c1" />)
    typeInBox('hold on')
    textarea().focus()
    pressEnter()
    // A browser takes focus off a box as it is disabled; jsdom leaves it there.
    textarea().blur()
    rerender(<ChatInput onSend={onSend} conversationId="c1" disabled />)
    await act(async () => fail(false))
    expect(textarea()).not.toHaveFocus()

    rerender(<ChatInput onSend={onSend} conversationId="c1" />)
    expect(textarea()).toHaveFocus()
  })

  it('leaves focus on what took it while the send was out', async () => {
    let fail = (_ok: boolean) => {}
    const onSend = () => new Promise<boolean>((resolve) => (fail = resolve))
    render(
      <>
        <input aria-label="search" />
        <ChatInput onSend={onSend} conversationId="c1" />
      </>,
    )
    typeInBox('hold on')
    pressEnter()
    screen.getByLabelText('search').focus()
    await act(async () => fail(false))
    expect(textarea().value).toBe('hold on')
    expect(screen.getByLabelText('search')).toHaveFocus()
  })
})

describe('ChatInput history', () => {
  const history = { name: 'agents' }
  const sendAll = (...texts: string[]) => {
    for (const text of texts) {
      typeInBox(text)
      pressEnter()
    }
  }

  it('walks back through what was sent and forward to an empty box', () => {
    render(<ChatInput onSend={vi.fn()} history={history} />)
    sendAll('first', 'second')
    pressUp()
    expect(textarea().value).toBe('second')
    pressUp()
    expect(textarea().value).toBe('first')
    pressUp()
    expect(textarea().value).toBe('first')
    pressDown()
    expect(textarea().value).toBe('second')
    pressDown()
    expect(textarea().value).toBe('')
  })

  it('recalls a send that failed', async () => {
    render(<ChatInput onSend={() => false} history={history} />)
    typeInBox('this one failed')
    pressEnter()
    await vi.waitFor(() => expect(textarea().value).toBe('this one failed'))
    typeInBox('')
    pressUp()
    expect(textarea().value).toBe('this one failed')
  })

  it('shares a history between composers of the same name, across reloads', () => {
    const { unmount } = render(<ChatInput onSend={vi.fn()} history={history} conversationId="c1" />)
    sendAll('from the first page')
    unmount()
    render(<ChatInput onSend={vi.fn()} history={history} conversationId="c2" />)
    pressUp()
    expect(textarea().value).toBe('from the first page')
  })

  it('keeps out what the host says must not be remembered', () => {
    const skip = (text: string) => text.startsWith('/auth')
    render(<ChatInput onSend={vi.fn()} history={{ name: 'agents', skip }} />)
    sendAll('kept', '/auth secret-token')
    expect(tabStorage.get('aiChatHistory:agents')).not.toContain('secret-token')
    pressUp()
    expect(textarea().value).toBe('kept')
  })

  it('remembers nothing without a history', () => {
    render(<ChatInput onSend={vi.fn()} />)
    sendAll('not remembered')
    pressUp()
    expect(textarea().value).toBe('')
    expect(tabStorage.size).toBe(0)
  })

  it('does not record a send with no text', () => {
    render(<ChatInput onSend={vi.fn()} allowEmpty history={history} />)
    pressEnter()
    expect(readHistory('agents')).toEqual([])
  })

  it('leaves the arrows to the caret in a draft', () => {
    render(<ChatInput onSend={vi.fn()} history={history} />)
    sendAll('sent')
    typeInBox('a draft')
    const notPrevented = pressUp()
    expect(notPrevented).toBe(true)
    expect(textarea().value).toBe('a draft')
  })

  it('hands the arrows back once the caret leaves the end of a recalled entry', () => {
    render(<ChatInput onSend={vi.fn()} history={history} />)
    sendAll('older', 'line one\nline two')
    pressUp()
    textarea().setSelectionRange(3, 3)
    expect(pressUp()).toBe(true)
    expect(textarea().value).toBe('line one\nline two')
  })

  it('treats an edited entry as a draft', () => {
    render(<ChatInput onSend={vi.fn()} history={history} />)
    sendAll('older', 'newer')
    pressUp()
    typeInBox('newer, edited')
    pressUp()
    expect(textarea().value).toBe('newer, edited')
  })

  it('reads an entry retyped after an edit as typing, not a recall', () => {
    const slash = { commands: [{ name: 'review' }], label: 'Commands' }
    render(<ChatInput onSend={vi.fn()} history={history} slash={slash} />)
    sendAll('/review')
    pressUp()
    expect(screen.queryByTestId('slash-menu')).toBeNull()
    typeInBox('/revie')
    typeInBox('/review')
    expect(screen.getByTestId('slash-menu')).toBeInTheDocument()
  })

  it('does not save a recalled entry as the draft', () => {
    render(<ChatInput onSend={vi.fn()} history={history} conversationId="c1" />)
    sendAll('sent')
    pressUp()
    expect(storage.has('aiChatDraft:c1')).toBe(false)
  })

  it('walks into the seed past what this tab sent', () => {
    const seed = ['from before', 'sent here']
    render(<ChatInput onSend={vi.fn()} history={{ name: 'agents', seed }} />)
    sendAll('sent here', 'only here')
    pressUp()
    expect(textarea().value).toBe('only here')
    pressUp()
    expect(textarea().value).toBe('sent here')
    pressUp()
    expect(textarea().value).toBe('from before')
  })

  it('recalls a seed with nothing sent in this tab', () => {
    render(<ChatInput onSend={vi.fn()} history={{ name: 'agents', seed: ['from before'] }} />)
    pressUp()
    expect(textarea().value).toBe('from before')
  })

  it('keeps out seeded text the host says must not be remembered', () => {
    const skip = (text: string) => text.startsWith('/auth')
    const seed = ['kept', '/auth secret-token', 'kept']
    render(<ChatInput onSend={vi.fn()} history={{ name: 'agents', seed, skip }} />)
    pressUp()
    expect(textarea().value).toBe('kept')
    pressUp()
    expect(textarea().value).toBe('kept')
    expect(readHistory('agents')).toEqual([])
  })

  it('moves a sent recalled entry to the newest place', () => {
    render(<ChatInput onSend={vi.fn()} history={history} />)
    sendAll('older', 'newer')
    pressUp()
    pressUp()
    pressEnter()
    expect(readHistory('agents')).toEqual(['older', 'newer', 'older'])
  })

  it('leaves arrows with a modifier or inside a composition alone', () => {
    render(<ChatInput onSend={vi.fn()} history={history} />)
    sendAll('sent')
    pressUp({ shiftKey: true })
    pressUp({ metaKey: true })
    pressUp({ isComposing: true })
    expect(textarea().value).toBe('')
  })

  it('takes ↑ over from editing the last message, until there is nothing to recall', () => {
    const onEditLastMessage = vi.fn()
    render(<ChatInput onSend={vi.fn()} history={history} onEditLastMessage={onEditLastMessage} />)
    pressUp()
    expect(onEditLastMessage).toHaveBeenCalledTimes(1)
    sendAll('sent')
    pressUp()
    expect(textarea().value).toBe('sent')
    expect(onEditLastMessage).toHaveBeenCalledTimes(1)
  })

  it('opens no slash menu on a recalled command, and ↑ keeps walking past it', () => {
    const slash = { commands: [{ name: 'review' }], label: 'Commands' }
    render(<ChatInput onSend={vi.fn()} history={history} slash={slash} />)
    sendAll('older', '/review')
    pressUp()
    expect(textarea().value).toBe('/review')
    expect(screen.queryByTestId('slash-menu')).toBeNull()
    pressUp()
    expect(textarea().value).toBe('older')
  })

  it('leaves ↑ to the slash menu while a command is being typed', () => {
    const slash = { commands: [{ name: 'review' }, { name: 'plan' }], label: 'Commands' }
    render(<ChatInput onSend={vi.fn()} history={history} slash={slash} />)
    sendAll('sent')
    typeInBox('/')
    expect(screen.getByTestId('slash-menu')).toBeInTheDocument()
    pressUp()
    expect(textarea().value).toBe('/')
  })
})

describe('ChatInput taking back what waits', () => {
  const waiting = (taken: RecalledMessage[] | Promise<RecalledMessage[]>) => ({
    available: true,
    take: vi.fn(() => Promise.resolve(taken)),
  })

  it('takes back what waits on ↑ in an empty box, ahead of the history', async () => {
    appendHistory('agents', 'older prompt')
    const recall = waiting([{ text: 'also the docs' }, { text: 'and the tests' }])
    render(<ChatInput onSend={vi.fn()} history={{ name: 'agents' }} recall={recall} />)
    expect(pressUp()).toBe(false)
    await act(async () => {})
    expect(textarea().value).toBe('also the docs\nand the tests')
    expect(recall.take).toHaveBeenCalledTimes(1)
  })

  it("brings a message's pastes back as cards, and sends them again by placeholder", async () => {
    const saved = { id: 3, placeholder: '[Pasted text #3 +200 lines]', lines: 200, bytes: 2400 }
    const upload = vi.fn()
    const onSend = vi.fn()
    const recall = waiting([{ text: `summarize\n\n${saved.placeholder}`, pastes: [saved] }])
    render(<ChatInput onSend={onSend} pastes={{ inlineMaxBytes: 1000, upload }} recall={recall} />)
    pressUp()
    await screen.findByText('paste-3.txt')
    expect(textarea().value).toBe('summarize')
    pressEnter()
    expect(onSend).toHaveBeenCalledWith(`summarize\n\n${saved.placeholder}`, undefined, undefined, [
      saved,
    ])
    expect(upload).not.toHaveBeenCalled()
  })

  it('keeps a paste taken back a card once it would fit inline, since the box never had its text', async () => {
    const saved = { id: 3, placeholder: '[Pasted text #3]', lines: 2, bytes: 40 }
    const pastes = { inlineMaxBytes: 10, upload: vi.fn() }
    const recall = waiting([{ text: saved.placeholder, pastes: [saved] }])
    const { rerender } = render(<ChatInput onSend={vi.fn()} pastes={pastes} recall={recall} />)
    pressUp()
    await screen.findByText('paste-3.txt')
    rerender(
      <ChatInput onSend={vi.fn()} pastes={{ ...pastes, inlineMaxBytes: 10_000 }} recall={recall} />,
    )
    expect(screen.getByText('paste-3.txt')).toBeInTheDocument()
    expect(textarea().value).toBe('')
  })

  it('leaves ↑ to the history when nothing waits', () => {
    appendHistory('agents', 'older prompt')
    const recall = { available: false, take: vi.fn() }
    render(<ChatInput onSend={vi.fn()} history={{ name: 'agents' }} recall={recall} />)
    pressUp()
    expect(textarea().value).toBe('older prompt')
    expect(recall.take).not.toHaveBeenCalled()
  })

  it('leaves the arrows to the caret in a draft', () => {
    const recall = waiting([{ text: 'also the docs' }])
    render(<ChatInput onSend={vi.fn()} recall={recall} />)
    typeInBox('a draft')
    expect(pressUp()).toBe(true)
    expect(recall.take).not.toHaveBeenCalled()
  })

  it('takes once while a take is out, and keeps what was typed meanwhile under what it brings back', async () => {
    appendHistory('agents', 'older prompt')
    let answer = (_taken: RecalledMessage[]) => {}
    const recall = {
      available: true,
      take: vi.fn(() => new Promise<RecalledMessage[]>((resolve) => (answer = resolve))),
    }
    render(<ChatInput onSend={vi.fn()} history={{ name: 'agents' }} recall={recall} />)
    pressUp()
    pressUp()
    expect(recall.take).toHaveBeenCalledTimes(1)
    expect(textarea().value).toBe('')
    typeInBox('typed meanwhile')
    await act(async () => answer([{ text: 'also the docs' }]))
    expect(textarea().value).toBe('also the docs\n\ntyped meanwhile')
  })

  it('leaves the box as it was when everything was read first', async () => {
    const recall = { ...waiting([]), placed: vi.fn() }
    render(<ChatInput onSend={vi.fn()} conversationId="c1" recall={recall} />)
    pressUp()
    await act(async () => {})
    expect(textarea().value).toBe('')
    expect(storage.has('aiChatDraft:c1')).toBe(false)
    expect(recall.placed).not.toHaveBeenCalled()
  })

  it('brings back what must not be remembered, without saving it as a draft', async () => {
    const history = { name: 'agents', skip: (text: string) => text.startsWith('/auth') }
    const recall = waiting([{ text: '/auth secret-token' }])
    render(<ChatInput onSend={vi.fn()} conversationId="c1" history={history} recall={recall} />)
    pressUp()
    await act(async () => {})
    expect(textarea().value).toBe('/auth secret-token')
    expect(storage.has('aiChatDraft:c1')).toBe(false)
  })

  it('never drafts a box holding what must not be remembered behind another message', async () => {
    const history = { name: 'agents', skip: (text: string) => text.startsWith('/auth') }
    const recall = waiting([{ text: 'also the docs' }, { text: '/auth secret-token' }])
    render(<ChatInput onSend={vi.fn()} conversationId="c1" history={history} recall={recall} />)
    pressUp()
    await act(async () => {})
    expect(textarea().value).toBe('also the docs\n/auth secret-token')
    typeInBox('also the docs\n/auth secret-token now')
    expect(storage.has('aiChatDraft:c1')).toBe(false)
  })

  it('keeps what comes back after the box moved on, with the draft typed there meanwhile', async () => {
    let answer = (_taken: RecalledMessage[]) => {}
    const recall = {
      available: true,
      take: vi.fn(() => new Promise<RecalledMessage[]>((resolve) => (answer = resolve))),
    }
    const { rerender } = render(<ChatInput onSend={vi.fn()} conversationId="c1" recall={recall} />)
    pressUp()
    typeInBox('typed meanwhile')
    rerender(<ChatInput onSend={vi.fn()} conversationId="c2" recall={recall} />)
    await act(async () => answer([{ text: 'also the docs' }]))
    expect(readDraft('c1')).toBe('also the docs\n\ntyped meanwhile')
    expect(textarea().value).toBe('')
  })

  it('puts what Edit takes back ahead of a draft, which ↑ in a draft leaves alone', async () => {
    const ref = createRef<ChatInputHandle>()
    const recall = waiting([{ text: 'also the docs' }, { text: 'and the tests' }])
    render(<ChatInput ref={ref} onSend={vi.fn()} recall={recall} />)
    typeInBox('my draft')
    expect(pressUp()).toBe(true)
    expect(recall.take).not.toHaveBeenCalled()
    await act(async () => ref.current?.recall())
    expect(textarea().value).toBe('also the docs\nand the tests\n\nmy draft')
    expect(textarea()).toHaveFocus()
  })

  it('lets a shown message go when the box fills while the take is out, keeping what typing needs', async () => {
    const ref = createRef<ChatInputHandle>()
    let answer: (taken: RecalledMessage[]) => void = () => {}
    const recall = {
      available: true,
      take: vi.fn(
        () =>
          new Promise<RecalledMessage[]>((resolve) => {
            answer = resolve
          }),
      ),
      placed: vi.fn(),
    }
    render(<ChatInput ref={ref} onSend={vi.fn()} recall={recall} />)
    let took: Promise<boolean> | undefined
    act(() => {
      took = ref.current?.recall({ focus: false, ifEmpty: true })
    })
    fireEvent.change(textarea(), { target: { value: 'my next message' } })
    const failed = { text: 'the failed one', shown: true }
    const queued = { text: 'the queued one' }
    let result: boolean | undefined
    await act(async () => {
      answer([failed, queued])
      result = await took
    })
    expect(result).toBe(true)
    expect(textarea().value).toBe('the queued one\n\nmy next message')
    // The host puts back what the box does not hold, such as images, for these only.
    expect(recall.placed).toHaveBeenCalledExactlyOnceWith([queued])
    expect(recall.placed.mock.calls[0]?.[0][0]).toBe(queued)
  })

  it('tells the host nothing went in when the box filled meanwhile let everything go', async () => {
    const ref = createRef<ChatInputHandle>()
    let answer: (taken: RecalledMessage[]) => void = () => {}
    const recall = {
      available: true,
      take: vi.fn(
        () =>
          new Promise<RecalledMessage[]>((resolve) => {
            answer = resolve
          }),
      ),
      placed: vi.fn(),
    }
    render(<ChatInput ref={ref} onSend={vi.fn()} recall={recall} />)
    let took: Promise<boolean> | undefined
    act(() => {
      took = ref.current?.recall({ focus: false, ifEmpty: true })
    })
    fireEvent.change(textarea(), { target: { value: 'my next message' } })
    let result: boolean | undefined
    await act(async () => {
      answer([{ text: 'the failed one', shown: true }])
      result = await took
    })
    expect(result).toBe(false)
    expect(textarea().value).toBe('my next message')
    expect(recall.placed).toHaveBeenCalledExactlyOnceWith([])
  })

  it('tells the host everything a take answered went into the box', async () => {
    const docs = { text: 'also the docs' }
    const tests = { text: 'and the tests' }
    const recall = { ...waiting([docs, tests]), placed: vi.fn() }
    render(<ChatInput onSend={vi.fn()} recall={recall} />)
    pressUp()
    await act(async () => {})
    expect(textarea().value).toBe('also the docs\nand the tests')
    expect(recall.placed).toHaveBeenCalledExactlyOnceWith([docs, tests])
    expect(recall.placed.mock.calls[0]?.[0][0]).toBe(docs)
    expect(recall.placed.mock.calls[0]?.[0][1]).toBe(tests)
  })

  it('takes back only into an empty box when asked, as a terminal refills only an empty line', async () => {
    const ref = createRef<ChatInputHandle>()
    const recall = waiting([{ text: 'rerun the flaky test' }])
    render(<ChatInput ref={ref} onSend={vi.fn()} recall={recall} />)
    fireEvent.change(textarea(), { target: { value: 'and check the docs' } })
    let took: boolean | undefined
    await act(async () => {
      took = await ref.current?.recall({ focus: false, ifEmpty: true })
    })
    expect(took).toBe(false)
    expect(recall.take).not.toHaveBeenCalled()
    expect(textarea().value).toBe('and check the docs')

    fireEvent.change(textarea(), { target: { value: '' } })
    await act(async () => {
      took = await ref.current?.recall({ focus: false, ifEmpty: true })
    })
    expect(took).toBe(true)
    expect(textarea().value).toBe('rerun the flaky test')
  })

  it('takes nothing into an empty box holding a paste card', async () => {
    const ref = createRef<ChatInputHandle>()
    const recall = waiting([{ text: 'rerun the flaky test' }])
    const upload = vi.fn(() => new Promise<PasteUploadResult>(() => {}))
    render(
      <ChatInput
        ref={ref}
        onSend={vi.fn()}
        recall={recall}
        pastes={{ inlineMaxBytes: 10, upload }}
      />,
    )
    fireEvent.paste(textarea(), {
      clipboardData: { files: [], getData: () => 'a long paste\n'.repeat(20) },
    })
    expect(screen.getByTestId('composer-pastes')).toBeInTheDocument()
    let took: boolean | undefined
    await act(async () => {
      took = await ref.current?.recall({ focus: false, ifEmpty: true })
    })
    expect(took).toBe(false)
    expect(recall.take).not.toHaveBeenCalled()
  })

  it('counts what came back into an empty box as holding it, before the box redraws', async () => {
    const ref = createRef<ChatInputHandle>()
    const take = vi
      .fn<() => Promise<RecalledMessage[]>>()
      .mockResolvedValueOnce([{ text: 'first' }])
      .mockResolvedValueOnce([{ text: 'second' }])
    render(<ChatInput ref={ref} onSend={vi.fn()} recall={{ available: true, take }} />)
    const took: boolean[] = []
    await act(async () => {
      took.push((await ref.current?.recall({ focus: false, ifEmpty: true })) ?? false)
      took.push((await ref.current?.recall({ focus: false, ifEmpty: true })) ?? false)
    })
    expect(took).toEqual([true, false])
    expect(take).toHaveBeenCalledTimes(1)
    expect(textarea().value).toBe('first')
  })

  it('takes back over a browsed entry, which ↓ then leaves in the box though it has its text', async () => {
    appendHistory('agents', 'older prompt')
    appendHistory('agents', 'rerun the flaky test')
    const ref = createRef<ChatInputHandle>()
    const recall = { available: false, take: vi.fn(async () => [{ text: 'rerun the flaky test' }]) }
    render(<ChatInput ref={ref} onSend={vi.fn()} history={{ name: 'agents' }} recall={recall} />)
    pressUp()
    expect(textarea().value).toBe('rerun the flaky test')
    let took: boolean | undefined
    await act(async () => {
      took = await ref.current?.recall({ focus: false, ifEmpty: true })
    })
    expect(took).toBe(true)
    pressDown()
    expect(textarea().value).toBe('rerun the flaky test')
  })

  it('leaves focus where it is when the host takes back unasked', async () => {
    const ref = createRef<ChatInputHandle>()
    const recall = waiting([{ text: 'also the docs' }])
    render(
      <>
        <input aria-label="Find" />
        <ChatInput ref={ref} onSend={vi.fn()} recall={recall} />
      </>,
    )
    const find = screen.getByLabelText('Find')
    find.focus()
    await act(async () => ref.current?.recall({ focus: false }))
    expect(textarea().value).toBe('also the docs')
    expect(find).toHaveFocus()
  })

  describe('with a fine pointer', () => {
    const original = window.matchMedia
    beforeEach(() => {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        value: (query: string) => ({
          matches: query === '(any-pointer: fine)',
          addEventListener: () => {},
          removeEventListener: () => {},
        }),
      })
    })
    afterEach(() => {
      Object.defineProperty(window, 'matchMedia', { configurable: true, value: original })
    })

    it('says ↑ edits what waits while something does, and keeps its own name for it', () => {
      const recall = { available: true, take: vi.fn() }
      const { rerender } = render(
        <ChatInput onSend={vi.fn()} placeholder="Message the session" recall={recall} />,
      )
      const box = screen.getByRole('textbox')
      expect(box).toHaveAttribute('placeholder', 'Press ↑ to edit queued messages')
      expect(box).toHaveAccessibleName('Message the session')
      rerender(
        <ChatInput
          onSend={vi.fn()}
          placeholder="Message the session"
          recall={{ ...recall, available: false }}
        />,
      )
      expect(box).toHaveAttribute('placeholder', 'Message the session')
    })
  })
})

describe('mergeHistory', () => {
  it.each([
    ['the seed alone', ['a', 'b'], [], ['a', 'b']],
    ['what was sent alone', [], ['a', 'b'], ['a', 'b']],
    ['a send the seed holds once', ['old', 'a'], ['a'], ['old', 'a']],
    [
      'a command between two seeded sends',
      ['old', 'a', 'b'],
      ['a', '/cmd', 'b'],
      ['old', 'a', '/cmd', 'b'],
    ],
    [
      'a command sent before older seeded text',
      ['old1', 'old2', 'a'],
      ['/cmd', 'a'],
      ['old1', 'old2', '/cmd', 'a'],
    ],
    [
      'a failed send after the seed',
      ['a', 'elsewhere'],
      ['a', 'failed'],
      ['a', 'elsewhere', 'failed'],
    ],
    ['a send repeated in the seed', ['a', 'x', 'a'], ['a'], ['a', 'x', 'a']],
    ['a repeat where they meet', ['a'], ['/cmd', 'a', 'a'], ['/cmd', 'a']],
  ])('merges %s', (_what, seed, sent, merged) => {
    expect(mergeHistory(seed, sent)).toEqual(merged)
  })
})

describe('chatHistory', () => {
  it('skips a repeat of the newest entry', () => {
    appendHistory('h', 'same')
    appendHistory('h', 'same')
    expect(readHistory('h')).toEqual(['same'])
  })

  it('keeps the newest entries when it runs out of room', () => {
    for (let i = 0; i < HISTORY_MAX_ENTRIES + 5; i++) {
      appendHistory('h', `entry ${i}`)
    }
    const kept = readHistory('h')
    expect(kept).toHaveLength(HISTORY_MAX_ENTRIES)
    expect(kept.at(0)).toBe('entry 5')
    expect(kept.at(-1)).toBe(`entry ${HISTORY_MAX_ENTRIES + 4}`)
  })

  it('stays inside its character budget', () => {
    for (let i = 0; i < 20; i++) {
      appendHistory('h', `${i} `.padEnd(DRAFT_MAX_LENGTH, 'x'))
    }
    const kept = readHistory('h')
    expect(kept.join('').length).toBeLessThanOrEqual(HISTORY_MAX_CHARS)
    expect(kept.at(-1)?.startsWith('19 ')).toBe(true)
  })

  it('keeps a prompt too long to be a draft', () => {
    const long = 'x'.repeat(DRAFT_MAX_LENGTH + 1)
    appendHistory('h', long)
    expect(readHistory('h')).toEqual([long])
  })

  it('does not keep text over its budget', () => {
    appendHistory('h', 'x'.repeat(HISTORY_MAX_CHARS + 1))
    expect(readHistory('h')).toEqual([])
  })

  it('stays out of storage that outlives the tab', () => {
    appendHistory('h', 'temporary')
    expect([...storage.keys()].some((key) => key.startsWith('aiChatHistory:'))).toBe(false)
  })

  it.each([
    ['text that is not JSON', 'nonsense'],
    ['JSON that is not a list', '{"text":"x"}'],
    ['entries that are not text', '[1,{"text":2}]'],
  ])('reads %s as an empty history', (_what, raw) => {
    tabStorage.set('aiChatHistory:h', raw)
    expect(readHistory('h')).toEqual([])
  })
})

const emojiConfig = resolveChatConfig({ emojiShortcodes: storyEmojiShortcodes })
const renderWithTable = (ui: ReactElement) =>
  render(ui, {
    wrapper: ({ children }) => (
      <ChatConfigProvider value={emojiConfig}>{children}</ChatConfigProvider>
    ),
  })

describe('ChatInput emoji shortcodes', () => {
  it('turns a shortcode into its emoji as its closing colon is typed', () => {
    const onSend = vi.fn()
    renderWithTable(<ChatInput onSend={onSend} conversationId="c1" />)
    typeKeys('look :eyes:')
    expect(textarea().value).toBe('look 👀')
    expect(JSON.parse(storage.get('aiChatDraft:c1') ?? '').text).toBe('look 👀')
    typeKeys(', ok')
    expect(textarea().value).toBe('look 👀, ok')
    pressEnter()
    expect(onSend).toHaveBeenCalledWith('look 👀, ok', undefined, undefined)
  })

  it('keeps the text after the caret, and the caret beside the emoji', () => {
    renderWithTable(<ChatInput onSend={vi.fn()} />)
    typeInBox('see :eyes later')
    textarea().setSelectionRange('see :eyes'.length, 'see :eyes'.length)
    typeKeys(':!')
    expect(textarea().value).toBe('see 👀! later')
    expect(textarea().selectionStart).toBe('see 👀!'.length)
  })

  it('completes a shortcode in a recalled prompt', () => {
    renderWithTable(<ChatInput onSend={vi.fn()} history={{ name: 'agents' }} />)
    typeInBox(':eyes')
    fireEvent.keyDown(textarea(), { key: 'Escape' })
    pressEnter()
    pressUp()
    typeKeys(':')
    expect(textarea().value).toBe('👀')
    expect(readHistory('agents')).toEqual([':eyes'])
  })

  it.each([
    [true, ':eyes:'],
    [false, '👀'],
  ])('with an input method composing %s, the closing colon leaves %j', (isComposing, want) => {
    renderWithTable(<ChatInput onSend={vi.fn()} />)
    typeInBox(':eyes')
    fireEvent.input(textarea(), {
      target: { value: ':eyes:', selectionStart: 6, selectionEnd: 6 },
      isComposing,
    })
    expect(textarea().value).toBe(want)
  })

  it('leaves pasted, unknown and mid-word shortcodes as written', () => {
    renderWithTable(<ChatInput onSend={vi.fn()} />)
    typeInBox(':eyes:')
    expect(textarea().value).toBe(':eyes:')
    typeInBox('')
    typeKeys(':notanemoji: https://example.com/:eyes:')
    expect(textarea().value).toBe(':notanemoji: https://example.com/:eyes:')
  })

  it('offers and completes nothing when the host gives no table', () => {
    render(<ChatInput onSend={vi.fn()} />)
    typeKeys('look :ey')
    expect(screen.queryByTestId('emoji-menu')).toBeNull()
    typeKeys('es:')
    expect(textarea().value).toBe('look :eyes:')
  })

  describe('menu', () => {
    const menu = () => screen.queryByTestId('emoji-menu')
    const options = () => screen.queryAllByRole('option')

    it('lists the emoji for the shortcode being typed once two characters follow the colon', () => {
      renderWithTable(<ChatInput onSend={vi.fn()} />)
      typeKeys('look :e')
      expect(menu()).toBeNull()
      typeKeys('y')
      expect(screen.getByRole('listbox', { name: 'Emoji' })).toBeInTheDocument()
      expect(options()[0]).toHaveTextContent('👁️:eye:')
      expect(options()[0]).toHaveAttribute('aria-selected', 'true')
      expect(textarea()).toHaveAttribute('aria-activedescendant', options()[0]?.id)
    })

    it.each(['Enter', 'Tab'])(
      'puts the highlighted emoji in place of the shortcode on %s',
      (key) => {
        const onSend = vi.fn()
        renderWithTable(<ChatInput onSend={onSend} conversationId="c1" />)
        typeKeys('look :ey')
        fireEvent.keyDown(textarea(), { key: 'ArrowDown' })
        fireEvent.keyDown(textarea(), { key })
        expect(onSend).not.toHaveBeenCalled()
        expect(textarea().value).toBe('look 👀 ')
        expect(textarea().selectionStart).toBe('look 👀 '.length)
        expect(JSON.parse(storage.get('aiChatDraft:c1') ?? '').text).toBe('look 👀 ')
        expect(menu()).toBeNull()
      },
    )

    it('puts a clicked emoji in place, keeping what follows the caret', () => {
      renderWithTable(<ChatInput onSend={vi.fn()} />)
      typeInBox('see :ey later')
      textarea().setSelectionRange('see :ey'.length, 'see :ey'.length)
      fireEvent.select(textarea())
      fireEvent.click(screen.getByRole('option', { name: ':eyes:' }))
      expect(textarea().value).toBe('see 👀 later')
      expect(textarea().selectionStart).toBe('see 👀'.length)
    })

    it('closes on Escape until the shortcode changes, and Enter then sends', () => {
      const onSend = vi.fn()
      renderWithTable(<ChatInput onSend={onSend} />)
      typeKeys(':ey')
      fireEvent.keyDown(textarea(), { key: 'Escape' })
      expect(menu()).toBeNull()
      typeKeys('e')
      expect(menu()).not.toBeNull()
      fireEvent.keyDown(textarea(), { key: 'Escape' })
      pressEnter()
      expect(onSend).toHaveBeenCalledWith(':eye', undefined, undefined)
    })

    it('closes as the caret leaves the shortcode or text is selected', () => {
      renderWithTable(<ChatInput onSend={vi.fn()} />)
      typeKeys(':eyes')
      textarea().setSelectionRange(2, 2)
      fireEvent.select(textarea())
      expect(menu()).toBeNull()
      textarea().setSelectionRange(0, 5)
      fireEvent.select(textarea())
      expect(menu()).toBeNull()
      textarea().setSelectionRange(5, 5)
      fireEvent.select(textarea())
      expect(menu()).not.toBeNull()
    })

    it('offers nothing in a recalled prompt, and ↑ keeps walking past it', () => {
      const onSend = vi.fn()
      renderWithTable(<ChatInput onSend={onSend} history={{ name: 'agents' }} />)
      typeInBox('older')
      pressEnter()
      typeKeys(':eye')
      fireEvent.keyDown(textarea(), { key: 'Escape' })
      pressEnter()
      expect(onSend).toHaveBeenLastCalledWith(':eye', undefined, undefined)
      pressUp()
      expect(textarea().value).toBe(':eye')
      expect(menu()).toBeNull()
      pressUp()
      expect(textarea().value).toBe('older')
    })
  })
})

describe('ChatInput shell mode', () => {
  // The box's placeholder is the one shell mode hides, so these find it by its role.
  const box = () => screen.getByRole('textbox') as HTMLTextAreaElement
  const type = (keys: string) => typeKeys(keys, box)
  const key = (k: string) => fireEvent.keyDown(box(), { key: k })
  const inShell = () => !!box().getAttribute('aria-describedby')

  it('takes a ! typed first as the prompt, and sends the line ! and all', () => {
    const onSend = vi.fn()
    render(<ChatInput onSend={onSend} shell conversationId="c1" />)
    type('!ls')
    expect(box().value).toBe('ls')
    expect(box()).toHaveAttribute('placeholder', '')
    expect(box()).toHaveAccessibleDescription(
      '! shell modeEnter runs it, and its output is added to the conversation',
    )
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent('shell mode')
    expect(JSON.parse(storage.get('aiChatDraft:c1') ?? '').text).toBe('!ls')
    key('Enter')
    expect(onSend).toHaveBeenCalledWith('!ls', undefined, undefined)
    expect(box()).toHaveAttribute('placeholder', 'Ask anything')
    expect(inShell()).toBe(false)
  })

  it('leaves the mode on backspace at the start, keeping the command', () => {
    render(<ChatInput onSend={vi.fn()} shell />)
    type('!ls')
    box().setSelectionRange(0, 0)
    expect(key('Backspace')).toBe(false)
    expect(box().value).toBe('ls')
    expect(inShell()).toBe(false)
    // A ! typed before the text leaves the caret at the command's start.
    type('!x')
    expect(box().value).toBe('xls')
    expect(inShell()).toBe(true)
  })

  it('leaves an empty command on Escape, before Escape reaches a running turn', () => {
    render(<ChatInput onSend={vi.fn()} shell />)
    type('!ls')
    expect(key('Escape')).toBe(true)
    expect(inShell()).toBe(true)
    fireEvent.change(box(), { target: { value: '' } })
    expect(key('Escape')).toBe(false)
    expect(box()).toHaveAttribute('placeholder', 'Ask anything')
    expect(inShell()).toBe(false)
  })

  it('takes a pasted shell line as the mode, caret at its end', () => {
    render(<ChatInput onSend={vi.fn()} shell />)
    fireEvent.change(box(), {
      target: { value: '!git status', selectionStart: 11, selectionEnd: 11 },
    })
    expect(box().value).toBe('git status')
    expect(box().selectionStart).toBe(10)
    expect(inShell()).toBe(true)
  })

  it('sends nothing for a bare !, even where an empty send is allowed', () => {
    const onSend = vi.fn()
    render(<ChatInput onSend={onSend} shell allowEmpty sendLabel="Send" />)
    type('!')
    key('Enter')
    expect(onSend).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    expect(inShell()).toBe(true)
  })

  it('walks only shell commands from a bare !, and everything from an empty box', () => {
    render(
      <ChatInput
        onSend={vi.fn()}
        shell
        history={{ name: 'agents', seed: ['fix it', '!make', 'explain the diff', '!git status'] }}
      />,
    )
    type('!')
    const walked = ['ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown'].map((k) => {
      key(k)
      return `${inShell() ? '!' : ''}${box().value}`
    })
    expect(walked).toEqual(['!git status', '!make', '!make', '!git status', '!'])

    key('Escape')
    key('ArrowUp')
    expect([box().value, inShell()]).toEqual(['git status', true])
    key('ArrowUp')
    expect([box().value, inShell()]).toEqual(['explain the diff', false])
  })

  it('keeps the mode in a draft', () => {
    const { unmount } = render(<ChatInput onSend={vi.fn()} shell conversationId="c1" />)
    type('!make test')
    unmount()
    render(<ChatInput onSend={vi.fn()} shell conversationId="c1" />)
    expect(box().value).toBe('make test')
    expect(inShell()).toBe(true)
  })

  it('leaves shortcodes in a command as typed', () => {
    renderWithTable(<ChatInput onSend={vi.fn()} shell />)
    type('!echo :ey')
    expect(screen.queryByTestId('emoji-menu')).toBeNull()
    type('es:')
    expect(box().value).toBe('echo :eyes:')
  })

  it("gives the hint line to the host's own hint", () => {
    render(<ChatInput onSend={vi.fn()} shell hint="Read-only while archived" />)
    type('!ls')
    expect(screen.getByText('Read-only while archived')).toBeInTheDocument()
    expect(screen.queryByText(/Enter runs it/)).toBeNull()
  })

  it('is a message like any other for a target without a shell', () => {
    renderWithTable(<ChatInput onSend={vi.fn()} />)
    typeKeys('!wow :eyes:')
    expect(textarea().value).toBe('!wow 👀')
    expect(textarea()).not.toHaveAccessibleDescription()
  })
})
