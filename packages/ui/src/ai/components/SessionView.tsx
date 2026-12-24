import {
  type ComponentProps,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useMarkdownReady } from '../../components/Markdown'
import { useChat } from '../core/ChatProvider'
import type { ApprovalAnswerHandler } from '../core/config'
import { listenWhileShown } from '../core/onScreen'
import { sliceReplies } from '../core/replySlices'
import { createTextIndex } from '../core/textIndex'
import useDragDrop from '../core/useDragDrop'
import { escapeClosesLayer } from '../core/useKeyboardShortcuts'
import type { ChatMessage as Message, StreamingStore } from '../types'
import ChatActivity from './ChatActivity'
import ChatInput, { type ChatInputHandle } from './ChatInput'
import type { MessageActions } from './ChatMessage'
import ChatMessageList, { type ChatMessageListHandle } from './ChatMessageList'
import DragOverlay from './DragOverlay'
import { type FindSource, TranscriptFindBar, useTranscriptFind } from './TranscriptFind'

type ComposerProps = Omit<
  ComponentProps<typeof ChatInput>,
  'ref' | 'onSend' | 'turn' | 'conversationId' | 'onEditLastMessage'
>

type ListProps = ComponentProps<typeof ChatMessageList>

const MARKDOWN_WAIT_MS = 1000

export interface SessionViewProps {
  /** Keys the composer's draft, so each conversation or session keeps its own. */
  sessionKey: string
  messages: Message[]
  /** Every message branch navigation and turn attribution look through;
   *  defaults to `messages`. */
  allMessages?: Message[]
  streamingMessage?: Message | null
  /** The reply being written, held outside React, in place of `streamingMessage`: each frame
   *  re-renders the reply's row alone, and the view only as the reply starts or ends. */
  streamingStore?: StreamingStore | undefined
  queuedMessages?: Message[]
  handedOverMessages?: ListProps['handedOverMessages']
  onRemoveQueued?: (id: string) => void
  canRemoveQueued?: (id: string) => boolean
  queueDelivery?: ListProps['queueDelivery']
  onSendQueuedNow?: ListProps['onSendQueuedNow']
  sendingQueuedNow?: ListProps['sendingQueuedNow']
  sendQueuedNowShortcut?: ListProps['sendQueuedNowShortcut']
  unsent?: ListProps['unsent']
  onRetryUnsent?: ListProps['onRetryUnsent']
  /** A turn the chat provider does not run, such as an agent session's: it
   *  drives the composer's Stop and Escape in place of the provider's stream. */
  turn?: { running: boolean; onStop: () => void; stopping?: boolean }
  onSend: ComponentProps<typeof ChatInput>['onSend']
  /** Whether a send adds to the transcript, which returns the list to its
   *  newest message first. A command that only opens a picker does not, and
   *  leaves the reader where they are. Every send does when unset. */
  addsToTranscript?: (content: string) => boolean
  /** Resends an edited user message as a new branch. Without it, messages
   *  cannot be edited. */
  onEdit?: (message: Message, content: string) => void
  onRegenerate?: (messageId: string) => void
  onRetry?: (messageId: string) => void
  onNavigateBranch?: (messageId: string) => void
  /** A promise it returns holds the approval as sending its answer until it settles. */
  onApprovalAnswer?: ApprovalAnswerHandler
  /** Buttons the host adds to a message's actions, after the view's own. A reply with no
   *  actions of its own shows them still. Stable, as a new one draws every message again. */
  messageActions?: MessageActions | undefined
  showAuthor?: boolean
  currentUsername?: string
  /** Shown above the transcript, such as a blocked allocation or an
   *  unreachable machine. */
  banners?: ReactNode
  /** In place of the transcript, such as a failed load with a way to retry. */
  error?: ReactNode
  /** Still loading the first messages: the transcript stays empty and the
   *  composer disabled. */
  loading?: boolean
  /** Files dropped anywhere on the view go to the composer, as if dropped on it. */
  dropFiles?: boolean
  footer?: ReactNode
  label?: string
  flush?: boolean
  /** Draws the transcript as a terminal does: every run of tool calls folds
   *  from its first call, failures and running calls included, and a thought
   *  shows whole while it streams. */
  foldEveryRun?: boolean
  workingIndicator?: boolean
  /** Pins the prompt of the turn in view over the transcript once it scrolls away. */
  pinPrompt?: boolean
  composer?: ComposerProps
  /** Finds text in the transcript: ⌘F, or FIND_IN_TRANSCRIPT_EVENT from the
   *  host's own control, opens a bar above it. A query typed a key at a time is
   *  counted once the reader pauses, and a pasted one at once; the view goes to
   *  the match at the pause, or on Enter. */
  find?: boolean
  /** For history the host has not loaded, as FindSource's `earlier`: loads every page back to
   *  the newest earlier message that matches the query and resolves to whether earlier ones
   *  may match still. Until it says none do, the count says more may match. */
  findEarlier?: FindSource['earlier']
  /** Find reads out of sight only the messages whose stored text holds the query, which a long
   *  conversation finds far faster with: a match only in text the view adds, such as a folded
   *  run's line or a tool's label, is then found once its row is drawn, not before. Rows on
   *  screen are read whole either way. */
  findReadsStored?: boolean
  onReachStart?: ListProps['onReachStart']
  loadingStart?: ListProps['loadingStart']
  earlierPrompt?: ListProps['earlierPrompt']
  loadReply?: ListProps['loadReply']
  ref?: Ref<SessionViewHandle> | undefined
}

export interface SessionViewHandle {
  /** Stops the turn as Escape does, for the host's own Stop outside the
   *  composer: what waits comes back to the composer first. */
  stop: () => Promise<void>
  /** Takes back into the composer what the host's `composer.recall` gives,
   *  as ↑ does, for a message the host learns later was never read, such as
   *  when its turn failed first. Focus held elsewhere stays there. Resolves
   *  to whether anything came back: `ifEmpty` takes nothing while the person
   *  has something in the box, as a terminal refills only an empty line. */
  recall: (options?: { ifEmpty?: boolean }) => Promise<boolean>
}

/** One conversation or agent session: its transcript, with the composer at
 *  the foot of the scrolling column. The host binds its own data and actions;
 *  what it leaves out (editing, regenerating, branches) the view leaves out. */
export default function SessionView({
  sessionKey,
  messages,
  allMessages,
  streamingMessage,
  streamingStore,
  queuedMessages,
  handedOverMessages,
  onRemoveQueued,
  canRemoveQueued,
  queueDelivery,
  onSendQueuedNow,
  sendingQueuedNow,
  sendQueuedNowShortcut,
  unsent,
  onRetryUnsent,
  turn,
  onSend,
  addsToTranscript,
  onEdit,
  onRegenerate,
  onRetry,
  onNavigateBranch,
  onApprovalAnswer,
  messageActions,
  showAuthor,
  currentUsername,
  banners,
  error,
  loading = false,
  dropFiles = false,
  footer,
  label,
  flush,
  foldEveryRun,
  workingIndicator,
  pinPrompt,
  composer,
  find = false,
  findEarlier,
  findReadsStored = false,
  onReachStart,
  loadingStart,
  earlierPrompt,
  loadReply,
  ref,
}: SessionViewProps) {
  const inputRef = useRef<ChatInputHandle>(null)
  const listRef = useRef<ChatMessageListHandle>(null)
  const editQueued = useCallback(() => inputRef.current?.recall(), [])
  const viewRef = useRef<HTMLDivElement>(null)
  // What find reads of the messages the list doesn't draw.
  const [textIndex] = useState(createTextIndex)
  const [editingId, setEditingId] = useState<string | null>(null)
  const { isStreaming: providerStreaming, stopStreaming } = useChat()
  const running = turn ? turn.running : providerStreaming
  const hostStop = turn?.onStop
  const takesBack = !!turn && !!composer?.recall?.available
  // As a terminal does, a stop first hands what waits back to the composer;
  // stopped first, the host would run it later unasked, or drop it.
  const stop = useCallback(async () => {
    if (!hostStop) {
      stopStreaming()
      return
    }
    if (takesBack) {
      await inputRef.current?.recall()
    }
    hostStop()
  }, [hostStop, takesBack, stopStreaming])
  useImperativeHandle(
    ref,
    () => ({
      stop,
      recall: async ({ ifEmpty = false } = {}) =>
        (await inputRef.current?.recall({ focus: false, ifEmpty })) ?? false,
    }),
    [stop],
  )

  // A transcript that arrives before the renderer would show its replies as
  // raw text, then reflow, so it waits; never longer than this, since raw text
  // beats a blank transcript when the load stalls. The list's empty state keeps
  // the composer mounted meanwhile.
  const markdownReady = useMarkdownReady(MARKDOWN_WAIT_MS)
  const transcript: Pick<
    ListProps,
    'messages' | 'allMessages' | 'streamingMessage' | 'streamingStore' | 'queuedMessages'
  > = markdownReady
    ? {
        messages,
        allMessages: allMessages ?? messages,
        ...(streamingStore
          ? { streamingStore }
          : streamingMessage !== undefined
            ? { streamingMessage }
            : {}),
        ...(queuedMessages ? { queuedMessages } : {}),
      }
    : { messages: [], allMessages: [], streamingMessage: null, queuedMessages: [] }
  const reveal = useCallback((id: string) => listRef.current?.reveal(id) ?? Promise.resolve(), [])
  // Find reads the messages as the list draws them: a long reply as its slices.
  const drawnMessages = useMemo(() => sliceReplies(transcript.messages), [transcript.messages])
  const findSource = useMemo<FindSource | undefined>(
    () =>
      find
        ? {
            messages: drawnMessages,
            index: textIndex,
            reveal,
            ...(findEarlier ? { earlier: findEarlier } : {}),
            ...(findReadsStored ? { storedOnly: true } : {}),
          }
        : undefined,
    [find, drawnMessages, textIndex, reveal, findEarlier, findReadsStored],
  )
  const finder = useTranscriptFind(viewRef, find, findSource)

  // Escape stops the turn, wherever the turn runs, while the view is on screen.
  useEffect(() => {
    if (!running) {
      return
    }
    return listenWhileShown(
      window,
      () => viewRef.current,
      (e) => e.key === 'Escape',
      (e) => {
        if (!e.defaultPrevented && !escapeClosesLayer(e.target)) {
          void stop()
        }
      },
    )
  }, [running, stop])

  // Stable, like the list's other handlers: a host that streams its own reply re-renders this view
  // for every frame of it, and a new handler would re-render every finished message with it.
  const saveEdit = useCallback(
    (id: string, content: string) => {
      const message = messages.find((m) => m.id === id && m.role === 'user')
      if (message && onEdit) {
        onEdit(message, content)
      }
      setEditingId(null)
    },
    [messages, onEdit],
  )
  const cancelEdit = useCallback(() => setEditingId(null), [])
  const startEdit = useCallback(
    (id: string) => {
      if (messages.some((m) => m.id === id && m.role === 'user')) {
        setEditingId(id)
      }
    },
    [messages],
  )
  const editLast = useCallback(() => {
    const last = messages.findLast((m) => m.role === 'user')
    if (last) {
      setEditingId(last.id)
    }
  }, [messages])

  const onFilesDropped = useCallback((files: FileList) => {
    inputRef.current?.addFiles(files)
  }, [])
  const { isDragging, dragHandlers } = useDragDrop({ onFilesDropped })
  const composerHeld = loading || !!composer?.disabled
  // A composer whose host takes the files takes none while it is held.
  const takesDrop = dropFiles && !(composer?.files && composerHeld)

  // A reader who scrolled up to read earlier turns still sees what they send and the reply to it.
  const send = useCallback<typeof onSend>(
    (...args) => {
      if (addsToTranscript?.(args[0]) ?? true) {
        listRef.current?.send()
      }
      return onSend(...args)
    },
    [onSend, addsToTranscript],
  )

  // A turn the provider runs gets the same working line an agent session's host passes in.
  const activity = composer?.activity ?? (!turn && running ? <ChatActivity /> : undefined)

  const input = (
    <ChatInput
      ref={inputRef}
      {...composer}
      activity={activity}
      onSend={send}
      conversationId={sessionKey}
      disabled={composerHeld}
      {...(turn ? { turn: { ...turn, onStop: () => void stop() } } : {})}
      {...(onEdit ? { onEditLastMessage: editLast } : {})}
    />
  )

  if (loading && !error) {
    return (
      <div ref={viewRef} className="flex h-full flex-col bg-(--theme-panel-bg)">
        {banners}
        <div className="flex-1" />
        {input}
      </div>
    )
  }

  return (
    <div className="relative flex h-full bg-(--theme-panel-bg)">
      <div
        ref={viewRef}
        className="flex min-w-0 flex-1 flex-col"
        {...(dropFiles ? dragHandlers : {})}
      >
        {isDragging && takesDrop && <DragOverlay className="rounded-lg" />}
        {banners}
        <TranscriptFindBar find={finder} />
        {error ?? (
          <ChatMessageList
            ref={listRef}
            {...transcript}
            handedOverMessages={handedOverMessages}
            {...(onRemoveQueued ? { onRemoveQueued } : {})}
            {...(canRemoveQueued ? { canRemoveQueued } : {})}
            {...(composer?.recall ? { onEditQueued: editQueued } : {})}
            {...(queueDelivery ? { queueDelivery } : {})}
            onSendQueuedNow={onSendQueuedNow}
            sendingQueuedNow={sendingQueuedNow}
            sendQueuedNowShortcut={sendQueuedNowShortcut}
            unsent={unsent}
            onRetryUnsent={onRetryUnsent}
            {...(turn ? { isStreaming: turn.running } : {})}
            editingMessageId={editingId}
            {...(showAuthor !== undefined ? { showAuthor } : {})}
            {...(currentUsername ? { currentUsername } : {})}
            {...(onNavigateBranch ? { onNavigateBranch } : {})}
            onEditMessage={onEdit ? startEdit : undefined}
            onSaveEdit={saveEdit}
            onCancelEdit={cancelEdit}
            onRegenerateMessage={onRegenerate}
            onRetryMessage={onRetry}
            {...(onApprovalAnswer ? { onApprovalAnswer } : {})}
            messageActions={messageActions}
            {...(footer ? { footer } : {})}
            {...(label ? { label } : {})}
            {...(flush ? { flush } : {})}
            {...(foldEveryRun ? { foldEveryRun } : {})}
            {...(pinPrompt ? { pinPrompt } : {})}
            {...(find
              ? {
                  textIndex,
                  // Reading only what holds the query waits for the reader to pause on one.
                  indexing: finder.open && (!findReadsStored || finder.searched !== null),
                  ...(findReadsStored && finder.searched !== null
                    ? { readsStored: finder.searched }
                    : {}),
                }
              : {})}
            {...(onReachStart ? { onReachStart } : {})}
            {...(loadingStart ? { loadingStart } : {})}
            {...(earlierPrompt ? { earlierPrompt } : {})}
            {...(loadReply ? { loadReply } : {})}
            workingIndicator={workingIndicator ?? !activity}
            inputElement={input}
          />
        )}
        {error && input}
      </div>
    </div>
  )
}
