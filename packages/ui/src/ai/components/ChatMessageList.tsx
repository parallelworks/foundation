import {
  Component,
  type ComponentProps,
  memo,
  type ReactNode,
  type Ref,
  type RefObject,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { Loader } from '../../components/Loader'
import { useStrings } from '../../components/Provider'
import { useElapsed } from '../../components/relativeTime'
import { Tooltip } from '../../components/Tooltip'
import { cx } from '../../cx'
import { formatDuration } from '../../format'
import { CheckIcon, ClockIcon, UploadIcon, WarningIcon } from '../../icons'
import { prefersReducedMotion } from '../../reducedMotion'
import { useChat, useChatStream } from '../core/ChatProvider'
import { type ApprovalAnswerHandler, useChatConfig } from '../core/config'
import { createGlide } from '../core/glide'
import { ReaderHoldContext } from '../core/readerHold'
import { replyOf, SLICE_PARTS, sliceReplies } from '../core/replySlices'
import { createRowMemory, type RowMemory, RowMemoryContext, useExpandAll } from '../core/rowMemory'
import type { TextIndex } from '../core/textIndex'
import { rowOf, storedHolds, visibleText } from '../core/transcriptFind'
import { type LoadReply, replyText } from '../core/useKeyboardShortcuts'
import type { ChatMessage as Message, StreamingStore, ToolCallPart } from '../types'
import Markdown from '../ui/Markdown'
import AgentMessageParts, { splitReply } from './agent/AgentMessageParts'
import ChatMessage, { type MessageActions, type ReplySeam } from './ChatMessage'
import { Reasoning, ReasoningBody } from './Reasoning'
import { TranscriptImages } from './TranscriptImages'

// How long after a click or key press inside the thread its growth counts as
// the reader's own.
const READER_GROWTH_MS = 600

const GLIDE_MS = 300

// How near the end, in pixels, the reader still counts as at it.
const BOTTOM_SLACK = 24

// The most the rows move at once, as a reply grows or the composer changes height, that they ease
// into: a few lines. More, such as a file's diff, would take the reader's eyes along with it.
const FOLLOW_GLIDE_PX = 96

// A conversation just opened settles as its code and pictures are drawn, before the reader has
// taken it in, and gliding then would only blur the first look at it.
const SETTLING_MS = 600

// How long a send waits for the host to show its message before the rows stop easing for it.
const SEND_WAIT_MS = 1500

const NO_MESSAGES: Message[] = []

const NO_SEAMS: ReadonlyMap<string, ReplySeam> = new Map()

const NO_STORE: StreamingStore = { subscribe: () => () => {}, getSnapshot: () => null }

// The pinned prompt of a turn that started before the first message the list was given.
const EARLIER_PROMPT = Symbol('earlier prompt')

// About how many parts the list draws at first. Every row drawn holds memory,
// which a phone has little of: a long agent session drawn whole is enough for
// the browser to close the tab. A longer conversation opens on a step of its
// end, as many more as fill the view before the first paint, then the rest of
// the window above them a step a frame: drawn in one task, it held a phone's
// first look at the end back.
const WINDOW_PARTS = 100
// About how many parts it draws at a time after that, one step a frame, while
// fewer than DRAW_SCREENS screens of turns lie beyond the view on a side: a
// slice of a long reply, a turn, or a message a host split a reply into. Each
// is cheap enough for a phone's frame, and a step of tall rows drawn at once
// would reach past KEEP_SCREENS and be let go of as soon as drawn.
const STEP_PARTS = SLICE_PARTS
const DRAW_SCREENS = 2
// Whole turns further than this from the view are let go of, so scrolling
// through a long conversation holds a few screens of it either side rather
// than all it passed. Further than DRAW_SCREENS, so what was let go of is not
// drawn again at once.
const KEEP_SCREENS = 4

/** State set only when it changes. React can render a component again, for nothing, when a state
 *  is set to the value it holds, and the list sets these as it follows every frame of a reply. */
function useChangingState<T>(initial: T): [T, (next: T) => void] {
  const [value, setValue] = useState(initial)
  const held = useRef(initial)
  const set = useCallback((next: T) => {
    if (!Object.is(held.current, next)) {
      held.current = next
      setValue(next)
    }
  }, [])
  return [value, set]
}

/** Where a window of about `parts` parts that ends before `end` starts: at the
 *  prompt of the turn it reaches into, so each turn drawn has its prompt. */
function windowStart(messages: Message[], end: number, parts = WINDOW_PARTS): number {
  let i = end
  let held = 0
  while (i > 0 && held < parts) {
    i--
    held += 1 + (messages[i]?.parts?.length ?? 0)
  }
  return turnStart(messages, i)
}

/** Where a window of about `parts` parts that starts at `start` ends: with the
 *  turn it reaches into. */
function windowEnd(messages: Message[], start: number, parts = WINDOW_PARTS): number {
  let i = start
  let held = 0
  while (i < messages.length && held < parts) {
    held += 1 + (messages[i]?.parts?.length ?? 0)
    i++
  }
  return i > start ? turnEnd(messages, i - 1) : i
}

/** Where the list may start or end what it draws: at a prompt, or at a part of a long reply
 *  that continues the one before, a slice of it or a message a host split it into. */
function opens(message: Message | undefined): boolean {
  return message?.role === 'user' || !!message?.continues
}

/** The prompt that opens the turn `i` is in, or the part of a long reply it is. */
function turnStart(messages: Message[], i: number): number {
  let at = i
  while (at > 0 && !opens(messages[at])) {
    at--
  }
  return at
}

/** Where the turn `i` is in ends: before the next prompt, or the next part of a long reply. */
function turnEnd(messages: Message[], i: number): number {
  let at = i + 1
  while (at < messages.length && !opens(messages[at])) {
    at++
  }
  return at
}

/** Holds the list at the height of its rows until they are next measured: see the resize observer. */
function holdHeight(floor: HTMLElement, content: HTMLElement) {
  floor.style.minHeight = `${content.offsetHeight}px`
}

/** What a message's row is known by, from being sent to being named by the server. */
const rowKey = (message: Message) => message.rowId ?? message.id

/** Rows the list must not let go of: one a reader is selecting text in, or
 *  one they reached with the keyboard, which would otherwise lose its place. */
function heldRows(content: Element): HTMLElement[] {
  const doc = content.ownerDocument
  const rows: (HTMLElement | null)[] = []
  const selection = doc.getSelection()
  if (selection && !selection.isCollapsed) {
    rows.push(rowOf(selection.anchorNode, content), rowOf(selection.focusNode, content))
  }
  const active = doc.activeElement
  if (active && active !== doc.body && active.matches(':focus-visible')) {
    rows.push(rowOf(active, content))
  }
  return rows.filter((row): row is HTMLElement => row !== null)
}

// About how many parts the list reads at a time for a search, between which
// the page goes on: few enough that a batch takes less than a phone's frame,
// so a key pressed meanwhile waits for one batch at most.
const READ_PARTS = 25

/** The next messages to read for a search: those the list doesn't draw and
 *  hasn't read, about READ_PARTS parts of them, nearest the window first. With a
 *  query, only those whose stored text holds it. */
function unread(
  messages: Message[],
  start: number,
  end: number,
  index: TextIndex,
  query: string | undefined,
): Message[] {
  const picked: number[] = []
  let parts = 0
  let up = start - 1
  let down = end
  let upward = true
  while (parts < READ_PARTS && (up >= 0 || down < messages.length)) {
    const i = (upward && up >= 0) || down >= messages.length ? up-- : down++
    upward = !upward
    const message = messages[i]
    if (
      !message ||
      message.pseudo ||
      index.get(message) !== undefined ||
      (query !== undefined && !storedHolds(messages, i, query))
    ) {
      continue
    }
    picked.push(i)
    parts += 1 + (message.parts?.length ?? 0)
  }
  return picked.sort((a, b) => a - b).flatMap((i) => messages[i] ?? [])
}

/** Out of sight and out of reach: the rows a search reads, as they would show. It draws the
 *  messages the list doesn't draw a batch at a time, reads each into the index and lets go of
 *  them. Its own state, so a batch draws only its rows and not the list around them. */
function SearchReader({
  messages,
  start,
  end,
  textIndex,
  indexing,
  readsStored,
  memory,
  rowProps,
}: {
  messages: Message[]
  start: number
  end: number
  textIndex: TextIndex
  indexing: boolean
  readsStored: string | undefined
  memory: RowMemory
  rowProps: Omit<MessageRowsProps, 'messages' | 'attached' | 'streaming'>
}) {
  // The messages it is reading now: drawn out of sight, read, let go of.
  const [reading, setReading] = useState<Message[]>(NO_MESSAGES)
  const readerRef = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new memory clears what was read, so reading starts again
  useEffect(() => {
    if (!indexing || reading.length > 0) {
      return
    }
    // The page goes on between batches.
    const timer = setTimeout(() => {
      const next = unread(messages, start, end, textIndex, readsStored)
      if (next.length > 0) {
        setReading(next)
      }
    }, 0)
    return () => clearTimeout(timer)
  }, [indexing, readsStored, textIndex, reading, messages, start, end, memory])
  useLayoutEffect(() => {
    if (reading.length === 0) {
      return
    }
    const rows = [...(readerRef.current?.children ?? [])]
    for (const message of reading) {
      const row = rows.find((r) => r instanceof HTMLElement && r.dataset['row'] === message.id)
      textIndex.set(message, row ? visibleText(row) : '')
    }
    setReading(NO_MESSAGES)
  }, [reading, textIndex])
  return (
    <div
      ref={readerRef}
      aria-hidden="true"
      inert
      className="pointer-events-none fixed top-0 left-0 h-0 w-full max-w-[var(--chat-column,50rem)] overflow-hidden opacity-0 [contain:strict]"
    >
      {reading.length > 0 && (
        <RowMemoryContext value={memory}>
          <MessageRows
            {...rowProps}
            messages={reading}
            attached={reading.at(-1) === messages.at(-1)}
            streaming={false}
          />
        </RowMemoryContext>
      )}
    </div>
  )
}

interface KeepPlaceProps {
  start: number
  end: number
  loadingRow: boolean
  keep: (loaderArrives: boolean) => void
}

/** Notes the place to keep as the window moves just before React changes the rows, not when the
 *  list asked for the move: a find step can scroll the list in between, and a place noted before
 *  it would scroll it back. A class, as no hook runs before a commit changes the page. */
class KeepPlace extends Component<KeepPlaceProps> {
  override getSnapshotBeforeUpdate(prev: KeepPlaceProps) {
    const { start, end, loadingRow, keep } = this.props
    if (prev.start !== start || prev.end !== end || prev.loadingRow !== loadingRow) {
      keep(loadingRow && prev.start === start && prev.end === end)
    }
    return null
  }

  override componentDidUpdate() {}

  override render() {
    return null
  }
}

const jumpClasses =
  'chat-composer chat-jump rounded-full px-3 py-1.5 text-xs font-medium theme-text transition-colors'

const pinFrameClasses = 'relative flex min-h-0 flex-1 flex-col'

export type QueueDelivery = 'afterReply' | 'nextStep'

/** Where a message the host shows before it has gone stands. */
export interface UnsentMessage {
  state: 'uploading' | 'failed'
  /** What its line says, in the reader's language. */
  text: string
}

interface ChatMessageListProps {
  messages: Message[]
  allMessages: Message[]
  /** The reply being written. Left unset, the list shows the chat provider's
   *  own stream; a host that streams elsewhere passes its reply, or null. */
  streamingMessage?: Message | null
  /** The reply being written, for a host that holds it outside React: in place of
   *  `streamingMessage`, and each frame re-renders the reply's row alone. */
  streamingStore?: StreamingStore | undefined
  queuedMessages?: Message[]
  onRemoveQueued?: (id: string) => void
  handedOverMessages?: readonly Message[] | undefined
  /** Which queued messages can still be taken back; all of them when unset. */
  canRemoveQueued?: (id: string) => boolean
  /** Puts every queued message that can still be taken back into the
   *  composer, as ↑ there does. Set, the queue shows its status once under
   *  the last message of each run that reads alike, and Edit on the last
   *  line, in place of a line and Remove under each message. */
  onEditQueued?: (() => void) | undefined
  /** When a queued message reaches the model: once the running reply
   *  finishes (the chat provider's queue), or between the agent's steps for a
   *  host that steers the turn in progress. A host with both kinds says which
   *  each message is. */
  queueDelivery?: QueueDelivery | ((messageId: string) => QueueDelivery)
  /** Hands the queued messages that wait for the agent's next step to the
   *  running turn at once. Set, their status line offers Send now. */
  onSendQueuedNow?: (() => void) | undefined
  sendingQueuedNow?: boolean | ReadonlySet<string> | undefined
  /** The composer's keys for the same, shown as keycaps in Send now's
   *  tooltip, written as `Kbd` takes them, such as `Mod+Enter`. */
  sendQueuedNowShortcut?: string | undefined
  /** Messages drawn, queued or in the conversation, that have not gone, by id: one waiting for
   *  its files to upload, or one whose files did not. Each says so under it, in place of its
   *  queue line, and one that failed offers Retry, and Edit where `onEditQueued` is set. */
  unsent?: ReadonlyMap<string, UnsentMessage> | undefined
  onRetryUnsent?: ((messageId: string) => void) | undefined
  editingMessageId?: string | null | undefined
  showAuthor?: boolean
  currentUsername?: string
  onNavigateBranch?: (messageId: string) => void
  onEditMessage?: ((messageId: string) => void) | undefined
  onSaveEdit?: (messageId: string, content: string) => void
  onCancelEdit?: () => void
  onRegenerateMessage?: ((messageId: string) => void) | undefined
  onRetryMessage?: ((messageId: string) => void) | undefined
  onOpenReasoning?: (reasoning: string, duration: number | null) => void
  onApprovalAnswer?: ApprovalAnswerHandler
  /** Buttons the host adds to each message's actions. */
  messageActions?: MessageActions | undefined
  inputElement?: ReactNode
  /** Whether a turn is in flight, when the host tracks that itself rather
   *  than streaming through the provider. */
  isStreaming?: boolean
  /** Rows without their own side padding, for a host that pads the column. */
  flush?: boolean
  /** Draws the transcript as a terminal does: every run of tool calls folds
   *  from its first call, failures and running calls included, and a thought
   *  shows whole while it streams. */
  foldEveryRun?: boolean
  /** Names the list, a live log, for assistive technology. Defaults to the
   *  chat strings' `thread.label`. */
  label?: string
  /** Rendered after the last message, inside the scrolling column. */
  footer?: ReactNode
  /** Off for a host that shows the turn's activity elsewhere, so the wait
   *  for the first frame is not announced twice. */
  workingIndicator?: boolean
  /** Pins the prompt of the turn in view to the top once it scrolls out of
   *  sight, as a terminal transcript does; a click returns to it. */
  pinPrompt?: boolean
  /** Draws every message at once, for a host that needs all of them on the
   *  page. Otherwise a long conversation draws its end, then the turns near the
   *  view as the reader scrolls, letting go of those it left far behind. */
  whole?: boolean
  /** Keeps the text a reader sees in each message the list doesn't draw, for
   *  a search of the whole conversation that doesn't draw it all. */
  textIndex?: TextIndex | undefined
  /** Reads the messages it doesn't draw into textIndex, a few at a time. */
  indexing?: boolean | undefined
  /** Reads only the messages it doesn't draw whose stored text holds this query, as
   *  `storedHolds` tells: the others are not drawn to be read. */
  readsStored?: string | undefined
  /** Asks for the messages before the first one given, once the reader is within two screens
   *  of it, or as the list opens when what it was given is shorter than that. With none given,
   *  as while the only reply loaded is still being written, it asks as the reader nears the top
   *  of that reply. It asks once for each first message, and not while `loadingStart` is set.
   *  Unset once the conversation's first message is among those given. */
  onReachStart?: (() => void) | undefined
  /** The messages before the first one given are loading: a row of a fixed height above it says
   *  so, in view for a reader already at the top. */
  loadingStart?: boolean | undefined
  /** The text of the prompt that opened the turn the first message given is in, when that
   *  prompt is not among them: the pin shows it over the messages before the first prompt. */
  earlierPrompt?: string | undefined
  /** Loads the start of a reply that continues from before the first message given, and
   *  resolves to all the reply said: copying it waits for it. Without it, a copy takes what is
   *  here. */
  loadReply?: LoadReply | undefined
  ref?: Ref<ChatMessageListHandle> | undefined
}

export interface ChatMessageListHandle {
  /** Returns to the newest content and follows it again. */
  jumpToLatest: () => void
  /** Returns to the newest content for a message being sent, which the rows make room for as it
   *  shows. Called before the host adds the message. */
  send: () => void
  /** Draws the turn a message is in and brings the message into view;
   *  resolves once it is drawn. One drawn already stays drawn. */
  reveal: (messageId: string) => Promise<void>
}

export default function ChatMessageList({
  messages: given,
  allMessages,
  streamingMessage: streamingMessageProp,
  streamingStore,
  queuedMessages,
  handedOverMessages,
  onRemoveQueued,
  canRemoveQueued,
  onEditQueued,
  queueDelivery = 'afterReply',
  onSendQueuedNow,
  sendingQueuedNow = false,
  sendQueuedNowShortcut,
  unsent,
  onRetryUnsent,
  editingMessageId,
  showAuthor,
  currentUsername,
  onNavigateBranch,
  onEditMessage,
  onSaveEdit,
  onCancelEdit,
  onRegenerateMessage,
  onRetryMessage,
  onOpenReasoning,
  onApprovalAnswer,
  messageActions,
  inputElement,
  isStreaming: isStreamingProp,
  flush,
  foldEveryRun,
  label,
  footer,
  workingIndicator = true,
  pinPrompt,
  whole = false,
  textIndex,
  indexing = false,
  readsStored,
  onReachStart,
  loadingStart = false,
  earlierPrompt,
  loadReply,
  ref,
}: ChatMessageListProps) {
  const messages = useMemo(() => sliceReplies(given), [given])
  const { adapter, isStreaming: providerStreaming } = useChat()
  const { isThinking, streamingContent, streamingReasoning, streamingParts, thinkingStartTime } =
    useChatStream()
  const isStreaming = isStreamingProp ?? providerStreaming
  const conversationId = messages[0]?.conversationId
  // One object per token rather than per render, so the streaming row's memo
  // holds while something else re-renders the list.
  // Once tool calls have started, the reply's text streams among them in the
  // parts, in the order it came, rather than as one block below them.
  const textInParts = streamingParts.some((part) => part.kind === 'text')
  const providerStreamingMessage = useMemo<Message | null>(
    () =>
      providerStreaming && streamingContent && !textInParts
        ? {
            id: 'streaming',
            role: 'assistant',
            content: streamingContent,
            timestamp: '',
            ...(conversationId ? { conversationId } : {}),
          }
        : null,
    [providerStreaming, streamingContent, textInParts, conversationId],
  )
  const streamingMessage = streamingStore
    ? null
    : streamingMessageProp === undefined
      ? providerStreamingMessage
      : streamingMessageProp
  // The list reads only whether a stored reply is there, so its frames re-render its row alone.
  const store = streamingStore ?? NO_STORE
  const storeReplies = useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot() !== null,
    () => store.getSnapshot() !== null,
  )
  const replying = streamingStore ? storeReplies : !!streamingMessage
  // Whether that reply goes on from the last message: it decides where the two meet, not its words.
  const storeReplyContinues = useSyncExternalStore(
    store.subscribe,
    () => !!store.getSnapshot()?.continues,
    () => !!store.getSnapshot()?.continues,
  )
  const replyContinues =
    replying && (streamingStore ? storeReplyContinues : !!streamingMessage?.continues)
  const streamingPartsMessage = useMemo<Message>(
    () => ({ id: 'streaming-parts', role: 'assistant', parts: streamingParts }),
    [streamingParts],
  )
  const { strings } = useChatConfig()
  const tThinking = strings.thinking
  // Stable across renders so memoized ChatMessage rows don't re-render on
  // every streamed token.
  const attachmentDownloadUrl = useMemo(() => {
    const attachments = adapter.attachments
    return attachments ? (id: string) => attachments.downloadUrl(id) : undefined
  }, [adapter])
  const onOpenAttachment = useMemo(() => {
    const open = adapter.attachments?.onOpen
    return open ? open.bind(adapter.attachments) : undefined
  }, [adapter])
  // A row looks through every message only to attribute its turn or to move between branches. A
  // host that streams its own reply rebuilds the array for every frame of it, which would
  // re-render every finished row that reads neither.
  const readsEveryMessage = (!!showAuthor && !!currentUsername) || !!onNavigateBranch
  const rowMessages = readsEveryMessage ? allMessages : NO_MESSAGES
  const containerRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const floorRef = useRef<HTMLDivElement>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const reasoningScrollRef = useRef<HTMLDivElement>(null)

  const messageCount = messages.length
  const streamingText = streamingMessage?.content
  const streamingMessageParts = streamingMessage?.parts

  const [finalThinkingDuration, setFinalThinkingDuration] = useState<number | null>(null)
  const [reasoningOpen, setReasoningOpen] = useState(false)

  // Track when thinking finishes to capture the final duration
  const wasThinkingRef = useRef(false)
  useEffect(() => {
    if (isThinking && !wasThinkingRef.current) {
      // Started thinking
      wasThinkingRef.current = true
      setFinalThinkingDuration(null)
    } else if (!isThinking && wasThinkingRef.current && thinkingStartTime) {
      // Stopped thinking - capture final duration
      wasThinkingRef.current = false
      setFinalThinkingDuration(Date.now() - thinkingStartTime)
    }
  }, [isThinking, thinkingStartTime])

  // Reset when streaming ends
  useEffect(() => {
    if (!isStreaming) {
      wasThinkingRef.current = false
      setFinalThinkingDuration(null)
      setReasoningOpen(false)
    }
  }, [isStreaming])

  // Auto-scroll reasoning preview to bottom as content streams
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll on content change
  useEffect(() => {
    if (reasoningScrollRef.current && isThinking) {
      reasoningScrollRef.current.scrollTop = reasoningScrollRef.current.scrollHeight
    }
  }, [streamingReasoning, isThinking])

  // The first message drawn once the reader has left the end or scrolled up
  // for more; until then the window follows the end as the conversation grows.
  const [from, setFrom] = useState<string | null>(null)
  // The last message drawn once the reader has scrolled far enough from the
  // end that it was let go of; until then the window reaches the end.
  const [to, setTo] = useState<string | null>(null)
  const endStart = useMemo(() => windowStart(messages, messages.length), [messages])
  const indexOf = useMemo(() => new Map(messages.map((m, i) => [m.id, i])), [messages])
  // The first message drawn while the window a conversation opens on fills in above its end;
  // undefined until the conversation's first messages arrive, and null once filled.
  const [fill, setFill] = useState<string | null>()
  if (fill === undefined && messages.length > 0) {
    const first = windowStart(messages, messages.length, STEP_PARTS)
    setFill(endStart > 0 && first > endStart ? (messages[first]?.id ?? null) : null)
  }
  const fromIndex = from === null ? -1 : (indexOf.get(from) ?? -1)
  const toIndex = to === null ? -1 : (indexOf.get(to) ?? -1)
  const fillIndex = fill ? (indexOf.get(fill) ?? -1) : -1
  const filling = !whole && fromIndex < 0 && fillIndex > endStart
  const start = whole ? 0 : fromIndex >= 0 ? fromIndex : filling ? fillIndex : endStart
  const end = whole || toIndex < start ? messages.length : toIndex + 1
  const attached = end === messages.length
  const drawn = useMemo(
    () => (start === 0 && end === messages.length ? messages : messages.slice(start, end)),
    [messages, start, end],
  )
  // What the reader opened in rows let go of, for when they are drawn again. Expand-all opens or
  // closes every block at once, those not drawn included, and a new conversation starts afresh.
  const expandAll = useExpandAll()
  const [conversations, setConversations] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new memory for each, not read from them
  const memory = useMemo(() => createRowMemory(), [expandAll, conversations])
  const windowRef = useRef({
    messages,
    indexOf,
    start,
    end,
    endStart,
    fill,
    filling,
    whole,
    editingMessageId,
    textIndex,
  })
  const startRef = useRef({ onReachStart, loadingStart })
  // Whether fitWindow asked for a window React has yet to draw. The scroll, the frame and the
  // resize observer can each call it before then, and would read the rows it lets go of again.
  const movingRef = useRef(false)
  useLayoutEffect(() => {
    windowRef.current = {
      messages,
      indexOf,
      start,
      end,
      endStart,
      fill,
      filling,
      whole,
      editingMessageId,
      textIndex,
    }
    startRef.current = { onReachStart, loadingStart }
    movingRef.current = false
  })
  // The first message the list last asked for the messages before: null for none, as above a
  // reply drawn alone, and undefined until it asks.
  const askedRef = useRef<string | null | undefined>(undefined)
  const { seams, writing: writingSeam } = useReplySeams(
    messages,
    !!foldEveryRun,
    loadReply,
    replyContinues,
  )
  const loadingRow = loadingStart && start === 0
  const asksForEarlier = !!onReachStart
  // What a search read of the messages depends on what the reader opened in them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new memory means what was read is stale
  useEffect(() => {
    textIndex?.clear()
  }, [memory, textIndex])
  // The first row in view and where it was, so the rows drawn or let go of
  // around it leave what the reader is looking at where it is.
  const keptRef = useRef<{ row: HTMLElement; top: number; offset: number } | null>(null)
  const jumpedRef = useRef(false)
  // A message reveal is drawing, and what to call once it shows.
  const revealRef = useRef<{ id: string; done: () => void } | null>(null)
  // The glide to a pinned prompt under way, which the reader's own scroll or another jump stops.
  const glideRef = useRef<AbortController | null>(null)
  // Set below, once what a rest settles is defined.
  const restRef = useRef(() => {})
  const [glide] = useState(() =>
    createGlide(
      () => contentRef.current,
      () => restRef.current(),
    ),
  )
  useEffect(() => glide.stop, [glide])

  // Notes the first row in view and where it is, for the rows drawn or let go of next to keep.
  // A reader already at the top as the loading row arrives is shown it instead.
  const keepPlace = useCallback(
    (loaderArrives = false) => {
      const el = containerRef.current
      const content = contentRef.current
      if (!el || !content) {
        return null
      }
      const rows = [...content.querySelectorAll<HTMLElement>(':scope > [data-row]')]
      // With no message drawn, as while the only reply loaded is still being written, the reply
      // stands for the place.
      const marks =
        rows.length > 0 ? rows : [...content.querySelectorAll<HTMLElement>(':scope > [data-reply]')]
      const box = el.getBoundingClientRect()
      // While the reply being written fills the view no row is in it, and the
      // last row, just above, stands for the place to keep.
      const shown =
        marks.find((row) => row.getBoundingClientRect().bottom > box.top) ?? marks.at(-1)
      // Not laid out, the list has no row in view.
      keptRef.current =
        shown && el.clientHeight > 0 && !(loaderArrives && el.scrollTop < 1)
          ? {
              row: shown,
              top: shown.getBoundingClientRect().top - glide.offset(),
              offset: shown.offsetTop,
            }
          : null
      return { el, content, rows, box, shown }
    },
    [glide],
  )

  // Draws the turns beyond either edge of the window once the reader is
  // within DRAW_SCREENS of it, or the window doesn't fill the view, and lets
  // go of whole turns more than KEEP_SCREENS from the view.
  const fitWindow = useCallback(() => {
    // The window a conversation opens on fills in a step a frame, not as the reader scrolls.
    if (windowRef.current.filling) {
      return
    }
    const place = keepPlace()
    if (!place || movingRef.current) {
      return
    }
    const { el, content, rows, box, shown } = place
    const { messages: all, indexOf: at, start: first, end: last, whole: every } = windowRef.current
    const view = el.clientHeight
    const { onReachStart: reachStart, loadingStart: loading } = startRef.current
    const firstId = all[0]?.id ?? null
    // A list following the end that is not there yet, as before its first move to it, reads a
    // place the reader never sees.
    const placed = !isNearBottomRef.current || el.scrollHeight - el.scrollTop - view < BOTTOM_SLACK
    if (
      reachStart &&
      !loading &&
      first === 0 &&
      view > 0 &&
      shown &&
      placed &&
      el.scrollTop <= view * DRAW_SCREENS &&
      askedRef.current !== firstId
    ) {
      askedRef.current = firstId
      reachStart()
    }
    // The reader or the host moved the window before it filled.
    if (windowRef.current.fill) {
      setFill(null)
    }
    // Not laid out yet, as in a hidden tab: its size says nothing about what fills it.
    if (every || view === 0 || rows.length === 0) {
      return
    }
    if (first > 0 && el.scrollTop <= view * DRAW_SCREENS) {
      setFrom(all[windowStart(all, first, STEP_PARTS)]?.id ?? null)
      return
    }
    if (last < all.length && el.scrollHeight - el.scrollTop - view <= view * DRAW_SCREENS) {
      const next = windowEnd(all, last, STEP_PARTS)
      setTo(next >= all.length ? null : (all[next - 1]?.id ?? null))
      return
    }
    const indexOfRow = (row: HTMLElement | undefined) => at.get(row?.dataset['row'] ?? '') ?? -1
    const keepTop = box.top - view * KEEP_SCREENS
    const keepBottom = box.top + view + view * KEEP_SCREENS
    const near = rows.filter((row) => {
      const r = row.getBoundingClientRect()
      return r.bottom >= keepTop && r.top <= keepBottom
    })
    const held = heldRows(content).map(indexOfRow)
    const editing = windowRef.current.editingMessageId
    if (editing) {
      held.push(at.get(editing) ?? -1)
    }
    const keep = [...held.filter((i) => i >= first && i < last), ...near.map(indexOfRow)]
    const lowest = keep.length > 0 ? Math.min(...keep) : indexOfRow(rows.at(-1))
    const highest = keep.length > 0 ? Math.max(...keep) : indexOfRow(rows[0])
    // A search reads a row let go of from what it showed, as the reader left it.
    const remember = (gone: (i: number) => boolean) => {
      const index = windowRef.current.textIndex
      for (const row of index ? rows : []) {
        const message = all[indexOfRow(row)]
        if (message && gone(indexOfRow(row))) {
          index?.set(message, visibleText(row))
        }
      }
    }
    const keepFrom = turnStart(all, lowest)
    if (keepFrom > first) {
      remember((i) => i < keepFrom)
      movingRef.current = true
      setFrom(all[keepFrom]?.id ?? null)
      return
    }
    const keepTo = turnEnd(all, highest)
    // Only what draws a row is let go of: messages that draw none, such as a compaction after the
    // last row, free nothing, and the end they hold would be drawn again the next frame, every frame.
    if (keepTo < last && rows.some((row) => indexOfRow(row) >= keepTo)) {
      remember((i) => i >= keepTo)
      movingRef.current = true
      setTo(all[keepTo - 1]?.id ?? null)
    }
  }, [keepPlace])

  // Draws the next step of the window a conversation opens on above what it drew. Once the rows
  // above the view reach past KEEP_SCREENS, more would be let go of as soon as drawn, and the
  // window holds where it is.
  const fillWindow = useCallback(() => {
    const place = keepPlace()
    if (!place) {
      return
    }
    const { el } = place
    const { messages: all, start: first, endStart: least } = windowRef.current
    const view = el.clientHeight
    // Not laid out, the list can't tell what fills the view, and nothing waits on its paint.
    if (view === 0) {
      setFill(null)
      return
    }
    if (el.scrollTop > view * KEEP_SCREENS) {
      setFrom(all[first]?.id ?? null)
      setFill(null)
      return
    }
    const next = windowStart(all, first, STEP_PARTS)
    setFill(next > least ? (all[next]?.id ?? null) : null)
  }, [keepPlace])

  // Stick-to-bottom: follow new content only while the user sits at the
  // bottom. Scrolling up releases it; scrolling back down to the bottom
  // re-arms it. Release must win over the autoscroll that grows the content
  // under the user, so wheel/touch release immediately (before any scroll
  // event is interpreted) and the scroll handler only re-arms on downward
  // movement — an upward scroll that stays within the threshold can never
  // flip the flag back.
  const isNearBottomRef = useRef(true)
  const lastScrollTopRef = useRef(0)
  // The position the rows on screen were last put at, which a browser moving a list that got
  // shorter does not change: what following then moves them by is what they ease over.
  const placedAtRef = useRef(0)
  // Mirrors the ref for the jump control; the ref stays the source of truth
  // for the scroll effects so a re-render never races them.
  const [pinned, setPinned] = useChangingState(true)
  const openedAtRef = useRef(0)
  // The composer's height as the position was last read.
  const dockHeightRef = useRef(0)
  // The last row drawn as a message is sent and where it was last painted, until the message is.
  const sentRef = useRef<{ row: Element | null; top: number; shown: boolean } | null>(null)
  // When the reader last clicked or typed in the rows: growth that soon after is theirs.
  const touchedAtRef = useRef(Number.NEGATIVE_INFINITY)
  const releaseReaderHold = useCallback(() => {
    touchedAtRef.current = Number.NEGATIVE_INFINITY
  }, [])

  // Ends following. Rows still easing stay where they are drawn, with the position taking up what
  // was left of the way, so nothing moves on under a reader who scrolled, or searched, to it. At
  // its end the list has no room to take up any, and they ease the rest.
  const releasedAtRef = useRef<number | null>(null)
  const release = useCallback(() => {
    isNearBottomRef.current = false
    setPinned(false)
    const el = containerRef.current
    const left = glide.offset()
    if (el && left !== 0) {
      const before = el.scrollTop
      el.scrollTop -= left
      glide.leave(left - (before - el.scrollTop))
      releasedAtRef.current = el.scrollTop
      lastScrollTopRef.current = el.scrollTop
      placedAtRef.current = el.scrollTop
    }
  }, [glide, setPinned])

  const handleScroll = useCallback(() => {
    if (!containerRef.current) {
      return
    }
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current
    // A composer that gets shorter, as one does by sending, leaves a list at its end past it, and
    // the browser moves the list back by as much. That is not the reader scrolling up.
    const dockHeight = dockRef.current?.offsetHeight ?? 0
    const shrank = Math.max(0, dockHeightRef.current - dockHeight)
    dockHeightRef.current = dockHeight
    const scrolledUp = scrollTop < lastScrollTopRef.current - (shrank && shrank + 1)
    // The event of the move `release` made says nothing of where the reader wants to be.
    const scrolledDown =
      scrollTop >= lastScrollTopRef.current && scrollTop !== releasedAtRef.current
    releasedAtRef.current = null
    lastScrollTopRef.current = scrollTop
    placedAtRef.current = scrollTop
    const { messages: all, end: last } = windowRef.current
    if (scrollHeight - scrollTop - clientHeight < BOTTOM_SLACK) {
      // The foot of a window that doesn't reach the end is not the latest.
      if (scrolledDown && last === all.length) {
        isNearBottomRef.current = true
      }
    } else if (scrolledUp) {
      // Only moving up leaves the bottom. Content that grows before a scroll to
      // it reports, such as a picture loading, opens a gap on the way down.
      release()
    }
    setPinned(isNearBottomRef.current)
    fitWindow()
  }, [fitWindow, release, setPinned])

  // Reads the position first: a jump up that its scroll event has not reported
  // yet has to count, or following would undo it before it was ever seen.
  const followBottom = useCallback(() => {
    const el = containerRef.current
    if (!el || !isNearBottomRef.current) {
      return
    }
    const before = placedAtRef.current
    handleScroll()
    if (isNearBottomRef.current) {
      el.scrollTop = el.scrollHeight
      lastScrollTopRef.current = el.scrollTop
      placedAtRef.current = el.scrollTop
      const moved = el.scrollTop - before
      if (
        !sentRef.current &&
        Math.abs(moved) <= FOLLOW_GLIDE_PX &&
        performance.now() - openedAtRef.current > SETTLING_MS
      ) {
        glide.by(moved, FOLLOW_GLIDE_PX)
      }
    }
  }, [glide, handleScroll])

  // Assigned, not animated: smooth scroll is throttled to nothing in a hidden tab.
  const jumpToLatest = useCallback(() => {
    glideRef.current?.abort()
    const el = containerRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
      lastScrollTopRef.current = el.scrollTop
      placedAtRef.current = el.scrollTop
      isNearBottomRef.current = true
      setPinned(true)
    }
    // A window that moves to the end goes to it once drawn, and takes the
    // position as its own: as the turns above go, the view would be carried
    // back to where the reader was, or moved in a way read as the reader
    // scrolling up, and the list would stop following the end.
    const { messages: all, start: first, end: last, whole: every } = windowRef.current
    jumpedRef.current = !every && (last < all.length || first !== windowRef.current.endStart)
    setFrom(null)
    setTo(null)
    setFill(null)
  }, [setPinned])

  // Notes where the last row is each frame until the host shows the message: what the composer
  // does as it empties has then been painted, and only what the message itself moves is left.
  const sendFrameRef = useRef(0)
  useEffect(() => () => cancelAnimationFrame(sendFrameRef.current), [])
  const send = useCallback(() => {
    const until = performance.now() + SEND_WAIT_MS
    const watch = () => {
      const row = [...(contentRef.current?.children ?? [])].findLast((child) =>
        child.matches('[data-row], [data-reply], [data-queued]'),
      )
      const top = row?.getBoundingClientRect().top ?? 0
      sentRef.current = { row: row ?? null, top, shown: false }
      sendFrameRef.current = requestAnimationFrame(next)
    }
    const next = () => {
      const sent = sentRef.current
      if (sent?.shown) {
        // This frame lays the message out and paints it; the observer that holds the rows for it
        // runs after this callback.
        sendFrameRef.current = requestAnimationFrame(() => {
          sentRef.current = null
        })
      } else if (sent && performance.now() < until) {
        watch()
      } else {
        sentRef.current = null
      }
    }
    // One sent just before may still be watched for.
    cancelAnimationFrame(sendFrameRef.current)
    watch()
    jumpToLatest()
  }, [jumpToLatest])

  const reveal = useCallback(
    (id: string) =>
      new Promise<void>((resolve) => {
        glideRef.current?.abort()
        // Whoever asked measures the message next, where it is rather than on its way there.
        glide.stop()
        const { messages: all, indexOf: at, start: first, end: last } = windowRef.current
        const i = at.get(id)
        if (i === undefined) {
          resolve()
          return
        }
        if (i >= first && i < last) {
          // Drawn, it stays drawn through a move the list asked for from where the view was
          // before, which would let go of it once drawn.
          if (movingRef.current) {
            const top = turnStart(all, i)
            const bottom = turnEnd(all, i)
            const lastId = bottom >= all.length ? null : (all[bottom - 1]?.id ?? null)
            setFrom((f) => (f !== null && (at.get(f) ?? -1) > top ? (all[top]?.id ?? null) : f))
            setTo((t) => (t !== null && (at.get(t) ?? all.length) < bottom - 1 ? lastId : t))
          }
          resolve()
          return
        }
        revealRef.current?.done()
        revealRef.current = { id, done: resolve }
        release()
        const from = turnStart(all, i)
        const to = Math.max(windowEnd(all, from), turnEnd(all, i))
        setFrom(all[from]?.id ?? null)
        setTo(to >= all.length ? null : (all[to - 1]?.id ?? null))
      }),
    [glide, release],
  )

  // A reader who left the end keeps the turns they left it from, as new
  // ones arrive below.
  useEffect(() => {
    if (!pinned) {
      setFrom((f) => f ?? windowRef.current.messages[windowRef.current.start]?.id ?? null)
    }
  }, [pinned])

  // A search drew every message, and the reader may be reading one it found.
  useEffect(() => {
    if (whole) {
      setFrom(windowRef.current.messages[0]?.id ?? null)
      setTo(null)
    }
  }, [whole])

  useImperativeHandle(ref, () => ({ jumpToLatest, send, reveal }), [jumpToLatest, send, reveal])

  // Attach listeners once the container ref is set (the empty state leaves it unset)
  const queuedCount = queuedMessages?.length ?? 0
  const grouped = !!onEditQueued
  const batchPending =
    typeof sendingQueuedNow === 'boolean' ? sendingQueuedNow : sendingQueuedNow.size > 0
  const handedOverIds = handedOverMessages && new Set(handedOverMessages.map((m) => m.id))
  const queued = (queuedMessages ?? []).map((msg) => {
    const removable = canRemoveQueued?.(msg.id) ?? true
    const handedOver = handedOverIds?.has(msg.id) ?? !removable
    const delivery = typeof queueDelivery === 'function' ? queueDelivery(msg.id) : queueDelivery
    const note = unsent?.get(msg.id)
    const reads = note ? note.state : handedOver ? 'handedOver' : delivery
    const sending =
      reads === 'nextStep' &&
      (typeof sendingQueuedNow === 'boolean' ? sendingQueuedNow : sendingQueuedNow.has(msg.id))
    return {
      msg,
      handedOver,
      removable: removable && !handedOver,
      delivery,
      note,
      reads: sending ? 'sending' : reads,
    }
  })
  // As of the last commit, so a message the turn takes from the queue joins the rows without
  // entering again: the reader has it on screen already.
  const queuedIdsRef = useRef<ReadonlySet<string>>(new Set())
  useLayoutEffect(() => {
    queuedIdsRef.current = new Set(queuedMessages?.map(rowKey))
  }, [queuedMessages])
  const editable = queued.some((q) => q.removable)
  const hasContent = messages.length > 0 || replying || queuedCount > 0
  const awaitingApproval = streamingParts.some((part) => part.kind === 'approval' && !part.resolved)
  const showWorkingIndicator =
    workingIndicator &&
    isStreaming &&
    !streamingReasoning &&
    !replying &&
    !textInParts &&
    !awaitingApproval
  // biome-ignore lint/correctness/useExhaustiveDependencies: hasContent re-attaches once the container ref is set; the empty state leaves it unset.
  useEffect(() => {
    const container = containerRef.current
    if (!container) {
      return
    }
    const releaseOnWheelUp = (e: WheelEvent) => {
      if (e.deltaY < 0) {
        release()
      }
    }
    container.addEventListener('scroll', handleScroll)
    container.addEventListener('wheel', releaseOnWheelUp, { passive: true })
    container.addEventListener('touchmove', release, { passive: true })
    return () => {
      container.removeEventListener('scroll', handleScroll)
      container.removeEventListener('wheel', releaseOnWheelUp)
      container.removeEventListener('touchmove', release)
    }
  }, [handleScroll, hasContent, release])

  // The prompt the pin shows, and the scrollbar's width so the pin lines up
  // with the column it overlays.
  const [anchor, setAnchor] = useChangingState<string | typeof EARLIER_PROMPT | null>(null)
  const [gutter, setGutter] = useChangingState(0)
  const anchorFrameRef = useRef(0)
  const findAnchor = useCallback(() => {
    if (!pinPrompt) {
      return
    }
    cancelAnimationFrame(anchorFrameRef.current)
    anchorFrameRef.current = requestAnimationFrame(() => {
      const el = containerRef.current
      const above = el ? promptAbove(el) : null
      const { messages: all, start: first } = windowRef.current
      setAnchor(el && above === undefined ? promptBeforeWindow(el, all, first) : (above ?? null))
      setGutter(el ? el.offsetWidth - el.clientWidth : 0)
    })
  }, [pinPrompt, setGutter, setAnchor])

  // biome-ignore lint/correctness/useExhaustiveDependencies: hasContent re-attaches once the container ref is set; the empty state leaves it unset.
  useEffect(() => {
    const container = containerRef.current
    if (!container || !pinPrompt) {
      return
    }
    findAnchor()
    container.addEventListener('scroll', findAnchor, { passive: true })
    return () => {
      container.removeEventListener('scroll', findAnchor)
      cancelAnimationFrame(anchorFrameRef.current)
    }
  }, [findAnchor, hasContent, pinPrompt])

  const jumpToPrompt = useCallback(() => {
    const el = containerRef.current
    // A prompt before the first message given: as near as the messages go, which asks for more.
    if (el && anchor === EARLIER_PROMPT) {
      release()
      el.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
      return
    }
    const row = el
      ? [...el.querySelectorAll<HTMLElement>('[data-prompt]')].find(
          (r) => r.dataset['prompt'] === anchor,
        )
      : undefined
    // A prompt the list let go of, above the slices of a long reply: drawn, then gone to.
    if (el && !row && typeof anchor === 'string') {
      release()
      void reveal(anchor).then(() => {
        const drawn = [...el.querySelectorAll<HTMLElement>('[data-prompt]')].find(
          (r) => r.dataset['prompt'] === anchor,
        )
        drawn?.focus({ preventScroll: true })
      })
      return
    }
    if (!el || !row) {
      return
    }
    release()
    glideRef.current?.abort()
    const left = () => row.getBoundingClientRect().top - el.getBoundingClientRect().top
    if (prefersReducedMotion()) {
      el.scrollTop += left()
    } else {
      // Aimed at the prompt each frame, not at where it was: the turns drawn
      // above on the way move it down, and a smooth scroll to an offset would
      // go on into them.
      const glide = new AbortController()
      glideRef.current = glide
      for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
        el.addEventListener(type, () => glide.abort(), { passive: true, signal: glide.signal })
      }
      const from = left()
      const began = performance.now()
      const step = () => {
        if (glide.signal.aborted || !row.isConnected) {
          glide.abort()
          return
        }
        const t = Math.min(1, (performance.now() - began) / GLIDE_MS)
        el.scrollTop += left() - from * (1 - t) ** 3
        if (t < 1) {
          requestAnimationFrame(step)
        } else {
          glide.abort()
        }
      }
      requestAnimationFrame(step)
    }
    // The pin goes once its prompt shows, so focus moves to the prompt rather than to the page.
    row.focus({ preventScroll: true })
  }, [anchor, release, reveal])

  // Scroll to bottom on initial load / conversation switch — runs before paint
  const hadMessagesRef = useRef(false)
  useLayoutEffect(() => {
    if (!containerRef.current || messageCount === 0) {
      return
    }
    if (!hadMessagesRef.current) {
      // First time we have messages — snap to bottom before paint
      hadMessagesRef.current = true
      openedAtRef.current = performance.now()
      containerRef.current.scrollTop = containerRef.current.scrollHeight
    }
  }, [messageCount])

  // Rows drawn or let go of above the one in view move it by their height:
  // scrolled by as much, the view stays put. A browser that anchors its scroll
  // has already done it, and nothing is left to move.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs as the window moves or the loading row comes and goes, which the effect measures rather than reads, and once the host can load what comes before
  useLayoutEffect(() => {
    const el = containerRef.current
    const kept = keptRef.current
    const revealing = revealRef.current
    if (revealing) {
      revealRef.current = null
      const row = [...(contentRef.current?.children ?? [])].find(
        (r) => r instanceof HTMLElement && r.dataset['row'] === revealing.id,
      )
      if (el && row) {
        glide.stop()
        el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top
        lastScrollTopRef.current = el.scrollTop
        placedAtRef.current = el.scrollTop
      }
      revealing.done()
    } else if (el && jumpedRef.current) {
      jumpedRef.current = false
      // The floor still holds the height of the turns the reader left, whose foot lies below
      // every row now drawn: the view would land on nothing, and the turns above be let go of.
      if (floorRef.current && contentRef.current) {
        holdHeight(floorRef.current, contentRef.current)
      }
      el.scrollTop = el.scrollHeight
      lastScrollTopRef.current = el.scrollTop
      placedAtRef.current = el.scrollTop
    } else if (el && kept?.row.isConnected) {
      const moved = kept.row.getBoundingClientRect().top - glide.offset() - kept.top
      if (Math.abs(moved) >= 1) {
        el.scrollTop += moved
        lastScrollTopRef.current = el.scrollTop
      }
      // What went in or out above moved every row by this much, which none of them shows.
      placedAtRef.current += kept.row.offsetTop - kept.offset
    }
    // Rows let go of can leave the list shorter than the position, and the
    // browser moves it up to the new end. That move is not the reader's: read
    // as one, the next follow of the end sees a scroll up and stops following.
    if (
      el &&
      el.scrollTop < lastScrollTopRef.current &&
      el.scrollHeight - el.clientHeight - el.scrollTop < 1
    ) {
      lastScrollTopRef.current = el.scrollTop
    }
    // Until the window a conversation opens on fills the view, its next step is drawn before the
    // browser paints, so the first look at the end is a full screen of it.
    if (el && windowRef.current.filling && el.scrollHeight <= el.clientHeight) {
      fillWindow()
      return
    }
    // The next step waits for the next frame, so no frame draws or lets go of more than one.
    const frame = requestAnimationFrame(() =>
      windowRef.current.filling ? fillWindow() : fitWindow(),
    )
    return () => cancelAnimationFrame(frame)
  }, [start, end, loadingRow, asksForEarlier, fitWindow, fillWindow, glide])

  // Reset hadMessages when conversation switches (messages go to 0 then back)
  useEffect(() => {
    if (messageCount === 0) {
      // Not as the list opens: a reply drawn alone has already been followed to its end.
      if (hadMessagesRef.current) {
        lastScrollTopRef.current = 0
      }
      hadMessagesRef.current = false
      placedAtRef.current = 0
      sentRef.current = null
      glide.stop()
      setFrom(null)
      setTo(null)
      setFill(undefined)
      setConversations((n) => n + 1)
    }
  }, [glide, messageCount])

  // Follows new content before it paints, streamed or not. Not animated: the
  // rest of a transcript a host catches up on after the list opened would
  // otherwise glide in over the reader's first look at it. Queued messages
  // render below the reply, so following it is what keeps them on screen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll on content/message changes
  useLayoutEffect(() => {
    followBottom()
  }, [streamingText, streamingParts, streamingMessageParts, messageCount, isStreaming, queuedCount])

  // The message sent shows where the composer held it: the rows above start from where they were
  // and rise with it, rather than jump by its height.
  const riseFromSend = useCallback(() => {
    const el = containerRef.current
    const sent = sentRef.current
    if (!el || !sent?.shown || !sent.row?.isConnected) {
      return
    }
    const moved = sent.top - sent.row.getBoundingClientRect().top
    // A reader far up the conversation goes to its end at once, not past all of it.
    if (Math.abs(moved) <= el.clientHeight) {
      glide.by(moved)
    }
  }, [glide])
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs as a message is added, after the list has followed it
  useLayoutEffect(() => {
    if (sentRef.current) {
      sentRef.current.shown = true
      riseFromSend()
    }
  }, [messageCount, queuedCount])

  // Follows content that grows after its reply finished, such as a card that
  // keeps showing what a tool is doing, while the reader sits at the bottom.
  //
  // It also holds the list at the content's last observed height until the
  // next observation. WebKit lays the list out partway through inserting an
  // inline SVG sized by its attributes, before the inserted rows count toward
  // the list's height. Rows swapped near the bottom (the finished reply taking
  // the streaming row's place, markdown replacing its loading text) would
  // otherwise clamp the position by their height, and the scroll event that
  // follows would read as the reader scrolling up.
  // biome-ignore lint/correctness/useExhaustiveDependencies: hasContent re-observes once the content mounts; it is absent in the empty state.
  useEffect(() => {
    const content = contentRef.current
    const floor = floorRef.current
    const dock = dockRef.current
    if (!content || !floor || typeof ResizeObserver === 'undefined') {
      return
    }
    // Growth the reader caused, such as opening a tool's row, stays put: the
    // row they clicked must not jump out from under the pointer.
    const touched = () => {
      touchedAtRef.current = performance.now()
    }
    content.addEventListener('click', touched, true)
    content.addEventListener('keydown', touched, true)
    const observer = new ResizeObserver(() => {
      holdHeight(floor, content)
      if (performance.now() - touchedAtRef.current > READER_GROWTH_MS) {
        followBottom()
      }
      // The turns drawn again above as the list returned to its end took several commits, and
      // only now, about to be painted, is the message where it will be.
      riseFromSend()
      if (sentRef.current?.shown) {
        sentRef.current = null
      }
      findAnchor()
      fitWindow()
    })
    observer.observe(content)
    // The composer sticks to the list's bottom edge, so as it grows, with a
    // line typed or a row of chips, it would cover the last lines.
    if (dock) {
      observer.observe(dock)
    }
    return () => {
      observer.disconnect()
      content.removeEventListener('click', touched, true)
      content.removeEventListener('keydown', touched, true)
    }
  }, [hasContent, findAnchor, fitWindow])

  restRef.current = () => {
    findAnchor()
    fitWindow()
  }

  // A touch screen's keyboard takes the bottom of the view, and the composer sticking above it
  // would cover a field typed in among the rows, such as an answer to a question. While one has
  // focus, the composer scrolls with the rows and the field stays in view as the keyboard opens.
  const [typingInRows, setTypingInRows] = useState(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: hasContent re-attaches once the content is drawn; the empty state has none.
  useEffect(() => {
    const content = contentRef.current
    if (!content) {
      return
    }
    // The keyboard opening resizes the visual viewport, and with some browsers the page too.
    const viewport = window.visualViewport ?? window
    let field: HTMLElement | null = null
    const keepInView = () => field?.scrollIntoView({ block: 'nearest' })
    const focusIn = (e: FocusEvent) => {
      if (
        e.target instanceof HTMLElement &&
        typesText(e.target) &&
        window.matchMedia?.('(pointer: coarse)').matches
      ) {
        field = e.target
        setTypingInRows(true)
      }
    }
    const focusOut = () => {
      field = null
      setTypingInRows(false)
    }
    content.addEventListener('focusin', focusIn)
    content.addEventListener('focusout', focusOut)
    viewport.addEventListener('resize', keepInView)
    return () => {
      viewport.removeEventListener('resize', keepInView)
      content.removeEventListener('focusin', focusIn)
      content.removeEventListener('focusout', focusOut)
    }
  }, [hasContent])

  // One keyed dock in both states, so the composer is not remounted as the
  // first message comes and goes: a send it is waiting on puts its text back
  // into the box it came from.
  const dock = inputElement && (
    <div
      key="composer"
      ref={dockRef}
      data-composer-dock=""
      className={cx('bottom-0 z-10', typingInRows ? 'relative' : 'sticky')}
    >
      {/* Rides on the composer's top edge: on its own it would stick at the
          same bottom as the composer and sit underneath it. */}
      {hasContent && !pinned && (
        <div className="pointer-events-none absolute inset-x-0 bottom-full flex justify-center pb-2">
          <button
            type="button"
            onClick={jumpToLatest}
            className={cx(jumpClasses, 'pointer-events-auto')}
          >
            {strings.chrome.jumpToLatest}
          </button>
        </div>
      )}
      {inputElement}
    </div>
  )

  // Scroll anchoring keeps a reader who scrolled up in place. At the bottom
  // the list follows on its own, and an anchoring adjustment (WebKit makes
  // one when markdown replaces its loading text) would read as the reader
  // scrolling up.
  // Positioned, so text for screen readers placed absolutely in the rows scrolls
  // with them instead of overflowing the page, which a scroll into view moves.
  const threadClasses = cx(
    'chat-thread relative flex-1 overflow-y-auto theme-scrollbar flex flex-col bg-(--theme-panel-bg)',
    pinned && '[overflow-anchor:none]',
  )

  const sendStatus = (
    <span key="send-status" role="status" className="sr-only">
      {queued.some((q) => q.reads === 'sending')
        ? strings.queue.sendingNow
        : // Each its own, so one more that failed for the same reason is said too.
          [...(unsent ?? [])].map(
            ([id, note]) => note.state === 'failed' && <span key={id}>{note.text} </span>,
          )}
    </span>
  )

  // If no messages and no streaming, just return empty scrollable container
  // The parent page handles the welcome/empty state UI. Queued messages still
  // render — a canceled first turn must keep them visible.
  // The empty state has the transcript's shape, so the first message keeps the
  // thread, the frame a prompt pins in and the composer as the nodes they were.
  // The spacer and footer are its own, so the transcript's held height never
  // stays in them.
  if (!hasContent) {
    const empty = (
      <div key="thread" className={threadClasses}>
        <div key="spacer" className="flex-1" />
        {footer && (
          <div
            key="footer"
            className={cx('w-full max-w-[var(--chat-column,50rem)] mx-auto', !flush && 'px-4')}
          >
            {footer}
          </div>
        )}
        {dock}
      </div>
    )
    return pinPrompt ? (
      <div className={pinFrameClasses}>
        {empty}
        {sendStatus}
      </div>
    ) : (
      <>
        {empty}
        {sendStatus}
      </>
    )
  }

  const pinnedText = !pinPrompt
    ? ''
    : anchor === EARLIER_PROMPT
      ? promptLine(earlierPrompt)
      : anchor
        ? promptLine(messages.find((m) => m.id === anchor)?.content)
        : ''

  const rowProps = {
    conversation: messages,
    seams,
    allMessages: rowMessages,
    prompts: !!pinPrompt,
    flush,
    foldEveryRun,
    editingMessageId,
    showAuthor,
    currentUsername,
    attachmentDownloadUrl,
    onOpenAttachment,
    onNavigateBranch,
    onEditMessage,
    onSaveEdit,
    onCancelEdit,
    onRegenerateMessage,
    onRetryMessage,
    onOpenReasoning,
    onApprovalAnswer,
    messageActions,
  }

  const reader = textIndex && (
    <SearchReader
      messages={messages}
      start={start}
      end={end}
      textIndex={textIndex}
      indexing={indexing}
      readsStored={readsStored}
      memory={memory}
      rowProps={rowProps}
    />
  )

  const list = (
    <div
      key="thread"
      ref={containerRef}
      // A live log: each new message is announced as it is added. Busy while a
      // reply streams, so a screen reader reads it once rather than word by word.
      role="log"
      aria-relevant="additions"
      aria-label={label ?? strings.thread.label}
      aria-busy={isStreaming || undefined}
      className={threadClasses}
    >
      {/* Holds the content's last observed height: see the resize observer. */}
      <div ref={floorRef} className="flex-1">
        <div
          ref={contentRef}
          data-transcript=""
          className="w-full max-w-[var(--chat-column,50rem)] mx-auto pt-4 pb-6 px-4"
        >
          {loadingRow && (
            <div
              role="status"
              aria-label={strings.thread.loadingEarlier}
              className="flex h-12 items-center justify-center gap-2 text-xs text-(--theme-muted-text-color)"
            >
              <Loader decorative size={14} color="var(--theme-muted-text-color)" />
              <span>{strings.thread.loadingEarlier}</span>
            </div>
          )}
          <KeepPlace start={start} end={end} loadingRow={loadingRow} keep={keepPlace} />
          <ReaderHoldContext value={releaseReaderHold}>
            <RowMemoryContext value={memory}>
              <TranscriptImages
                messages={given}
                reply={[streamingPartsMessage, streamingMessage]}
                streamingStore={streamingStore}
                queued={queued.map(({ msg }) => msg)}
                downloadUrl={attachmentDownloadUrl}
                hostOpensSent={!!onOpenAttachment}
              >
                <MessageRows
                  {...rowProps}
                  messages={drawn}
                  attached={attached}
                  streaming={replying}
                  queuedIds={queuedIdsRef}
                  sent={sentRef}
                  unsent={unsent}
                  onRetryUnsent={onRetryUnsent}
                  onEditUnsent={onEditQueued}
                />
                {/* Thinking / "Thought for" section — visible during and after thinking */}
                {attached && isStreaming && streamingReasoning && (
                  <div key="thinking" className="animate-chat-enter">
                    <div className={cx('pt-3', !flush && 'sm:px-4')}>
                      <Reasoning
                        label={
                          <ThinkingLabel
                            startedAt={isThinking ? thinkingStartTime : undefined}
                            finalDuration={finalThinkingDuration}
                          />
                        }
                        shimmer={isThinking}
                        open={reasoningOpen}
                        onOpenChange={setReasoningOpen}
                        onOpenPanel={
                          onOpenReasoning &&
                          (() => onOpenReasoning(streamingReasoning, finalThinkingDuration))
                        }
                        // While thinking, its tail, faded at the top, so the work shows without taking the page.
                        preview={
                          isThinking && (
                            <ReasoningBody className="chat-reasoning-tail">
                              <div ref={reasoningScrollRef} className="max-h-20 overflow-y-hidden">
                                <Markdown isStreaming>{streamingReasoning}</Markdown>
                              </div>
                            </ReasoningBody>
                          )
                        }
                      >
                        <Markdown isStreaming={isThinking}>{streamingReasoning}</Markdown>
                      </Reasoning>
                    </div>
                  </div>
                )}
                {/* Tool calls and other parts streamed this turn, between the
                  thinking header and the answer — mirrors the stored-message
                  layout where parts precede content. */}
                {attached && isStreaming && streamingParts.length > 0 && (
                  <div
                    key="streaming-parts"
                    className={cx('animate-chat-enter py-1', !flush && 'sm:px-4')}
                  >
                    <AgentMessageParts message={streamingPartsMessage} isStreaming={isStreaming} />
                  </div>
                )}
                {/* Working indicator — until the answer starts streaming */}
                {attached && showWorkingIndicator && (
                  <div key="waiting" className="animate-chat-enter">
                    <div className={cx('py-3', !flush && 'sm:px-4')}>
                      <div className="animate-shimmer text-shimmer text-sm">
                        {tThinking.ellipsis}
                      </div>
                    </div>
                  </div>
                )}
                {attached && replying && (
                  <div key="streaming" data-reply="" className="animate-chat-enter">
                    {streamingStore ? (
                      <StoredReply
                        store={streamingStore}
                        onDraw={followBottom}
                        allMessages={rowMessages}
                        flush={flush}
                        foldEveryRun={foldEveryRun}
                        isStreaming={isStreaming}
                        seam={writingSeam}
                        attachmentDownloadUrl={attachmentDownloadUrl}
                        onOpenAttachment={onOpenAttachment}
                        onApprovalAnswer={onApprovalAnswer}
                      />
                    ) : (
                      streamingMessage && (
                        <ChatMessage
                          message={streamingMessage}
                          allMessages={rowMessages}
                          flush={flush}
                          foldEveryRun={foldEveryRun}
                          isStreaming={isStreaming}
                          seam={writingSeam}
                          attachmentDownloadUrl={attachmentDownloadUrl}
                          onOpenAttachment={onOpenAttachment}
                          onApprovalAnswer={onApprovalAnswer}
                        />
                      )
                    )}
                  </div>
                )}
                {attached &&
                  queued.map(({ msg, handedOver, removable, delivery, note, reads }, i) => (
                    <QueuedMessage
                      key={rowKey(msg)}
                      message={msg}
                      allMessages={rowMessages}
                      flush={flush}
                      attachmentDownloadUrl={attachmentDownloadUrl}
                      onOpenAttachment={onOpenAttachment}
                      handedOver={handedOver}
                      delivery={delivery}
                      unsent={note}
                      onRetryUnsent={onRetryUnsent}
                      // Grouped, a run of messages that read alike says so once, under its last. One
                      // that failed always does, as its line is where it is sent again.
                      showStatus={
                        !grouped ||
                        reads === 'failed' ||
                        queued[i + 1]?.reads !== reads ||
                        queued[i + 1]?.note?.text !== note?.text
                      }
                      grouped={grouped}
                      stacked={grouped && i > 0}
                      onRemove={!grouped && removable ? onRemoveQueued : undefined}
                      onEdit={
                        grouped && editable && i === queued.length - 1 ? onEditQueued : undefined
                      }
                      onSendNow={
                        reads === 'nextStep' && !batchPending ? onSendQueuedNow : undefined
                      }
                      sending={reads === 'sending'}
                      sendNowShortcut={sendQueuedNowShortcut}
                    />
                  ))}
                {attached && footer}
              </TranscriptImages>
            </RowMemoryContext>
          </ReaderHoldContext>
          <div className="h-8" />
        </div>
      </div>
      {!pinned && !inputElement && (
        <div className="sticky bottom-4 z-10 flex h-0 items-start justify-center overflow-visible">
          <button
            type="button"
            onClick={jumpToLatest}
            className={cx(jumpClasses, '-translate-y-full')}
          >
            {strings.chrome.jumpToLatest}
          </button>
        </div>
      )}
      {dock}
    </div>
  )

  if (!pinPrompt) {
    return (
      <>
        {list}
        {sendStatus}
        {reader}
      </>
    )
  }
  // The pin lies over the log rather than in it, so its coming and going is
  // not announced as a new message. It comes first so the tab order meets it
  // where it shows, at the top.
  return (
    <div className={pinFrameClasses}>
      {anchor && pinnedText && (
        <PinnedPrompt
          text={pinnedText}
          label={strings.thread.jumpToPrompt(pinnedText)}
          gutter={gutter}
          flush={flush}
          onJump={jumpToPrompt}
        />
      )}
      {list}
      {sendStatus}
      {reader}
    </div>
  )
}

// A task list's checkbox in a reply is an input too, but takes no typing.
function typesText(el: HTMLElement): boolean {
  return el.isContentEditable || el.matches('textarea, input:not([type="checkbox"])')
}

/** The prompt whose turn the top of the view is in, once all of it has
 *  scrolled above; null while any of it still shows, and undefined when no
 *  prompt drawn starts above the view. A prompt at the very top edge opens the
 *  turn in view, so the one before it is not pinned. */
function promptAbove(container: HTMLElement): string | null | undefined {
  const top = container.getBoundingClientRect().top
  const prompts = [...container.querySelectorAll<HTMLElement>('[data-prompt]')]
  for (const row of prompts.reverse()) {
    if (row.getBoundingClientRect().top <= top + 1) {
      const bubble = row.querySelector('.chat-bubble-user') ?? row
      return bubble.getBoundingClientRect().bottom <= top ? (row.dataset['prompt'] ?? null) : null
    }
  }
  return undefined
}

/** The prompt of the turn the first message drawn is in, while the top of the view is in the
 *  messages drawn before any prompt among them: the one before those drawn, as a long reply drawn
 *  from a slice has, or the earlier prompt, before the first message given. Without its text, the
 *  pin shows nothing there. */
function promptBeforeWindow(
  container: HTMLElement,
  messages: Message[],
  start: number,
): string | typeof EARLIER_PROMPT | null {
  const first = container.querySelector<HTMLElement>(
    '[data-transcript] > [data-row], [data-transcript] > [data-reply]',
  )
  if (
    !first ||
    first.hasAttribute('data-prompt') ||
    first.getBoundingClientRect().top > container.getBoundingClientRect().top + 1
  ) {
    return null
  }
  for (let i = start - 1; i >= 0; i--) {
    const message = messages[i]
    if (message?.role === 'user') {
      return message.id
    }
  }
  return EARLIER_PROMPT
}

/** The prompt's first line, marked when more follows, as the terminal pins it. */
function promptLine(text: string | null | undefined): string {
  const [head = '', ...rest] = (text ?? '').trim().split('\n')
  return rest.some((line) => line.trim()) ? `${head}…` : head
}

// Stands in for the reply still being written after the messages it continues: a call that joins
// any run, so the run that ends them is drawn in the reply's row. It is never drawn itself.
const NEXT_STEP: Message = {
  id: '\u0000next-step',
  role: 'assistant',
  parts: [
    { kind: 'tool_call', id: '\u0000next-step', name: '\u0000next-step', args: '{}', status: 'ok' },
  ],
}

interface DrawnSeams {
  seams: ReadonlyMap<string, ReplySeam>
  /** Where the reply still being written stands, when it continues the last message. */
  writing: ReplySeam | undefined
}

const NO_DRAWN_SEAMS: DrawnSeams = { seams: NO_SEAMS, writing: undefined }

/** Where each message stands in a reply that continues across messages, for those that do:
 *  kept from one render to the next while the reply's messages stay the same objects, so their
 *  rows stay memoized as the rest of the conversation changes. With `continuedByReply`, the reply
 *  still being written continues the last message: the run of calls that ends it goes to the
 *  reply's row, which folds it with the reply's own first calls or draws it as it was. */
function useReplySeams(
  messages: Message[],
  foldEveryRun: boolean,
  loadReply: LoadReply | undefined,
  continuedByReply: boolean,
): DrawnSeams {
  const { slots } = useChatConfig()
  const toolRenderers = slots.toolRenderers
  const toolPresentation = slots.toolPresentation
  const kept = useRef<{ messages: Message[]; seams: ReplySeam[]; written: boolean }[]>([])
  return useMemo(() => {
    const written = continuedByReply && messages.at(-1)?.role === 'assistant'
    if (!written && !messages.some((m) => m.continues)) {
      kept.current = []
      return NO_DRAWN_SEAMS
    }
    const hostDrawn = (name: string) => !!toolRenderers?.[name]
    const joinsRollup = (part: ToolCallPart, message: Message) => {
      const p = toolPresentation?.(part, replyOf(message))
      return !!p?.rollup && !p.open
    }
    const previous = kept.current
    kept.current = []
    const seams = new Map<string, ReplySeam>()
    let writing: ReplySeam | undefined
    for (let start = 0; start < messages.length; ) {
      let end = start + 1
      while (messages[end]?.continues) {
        end++
      }
      const reply = messages.slice(start, end)
      // The reply began before the first message given.
      const cut = start === 0 && !!messages[0]?.continues
      // The reply still being written goes on from this one.
      const goesOn = written && end === messages.length
      if (reply.length > 1 || cut || goesOn) {
        const same = previous.find(
          (p) =>
            p.written === goesOn &&
            p.messages.length === reply.length &&
            p.messages.every((m, i) => m === reply[i]),
        )
        const drawn =
          same?.seams ??
          replySeams(
            goesOn ? [...reply, NEXT_STEP] : reply,
            cut,
            hostDrawn,
            joinsRollup,
            foldEveryRun,
            loadReply,
          )
        kept.current.push({ messages: reply, seams: drawn, written: goesOn })
        reply.forEach((m, i) => {
          const seam = drawn[i]
          if (seam) {
            seams.set(m.id, seam)
          }
        })
        const next = goesOn ? drawn[reply.length] : undefined
        if (next) {
          // The reply draws what leads into its row ahead of its own calls, and says nothing to
          // copy while it is written.
          const lead = next.parts?.lead ?? []
          writing = {
            continues: true,
            continued: false,
            parts: lead.length > 0 ? { lead, cut: 0 } : undefined,
            said: undefined,
          }
        }
      }
      start = end
    }
    return { seams, writing }
  }, [messages, foldEveryRun, toolRenderers, toolPresentation, loadReply, continuedByReply])
}

function replySeams(
  reply: Message[],
  cut: boolean,
  hostDrawn: (name: string) => boolean,
  joinsRollup: (part: ToolCallPart, message: Message) => boolean,
  foldEveryRun: boolean,
  loadReply: LoadReply | undefined,
): ReplySeam[] {
  // Parts fold across messages only where each message but the last is parts alone: the
  // content of a reply that has some is drawn under its parts.
  const folds = reply.slice(0, -1).every((m) => !m.content)
  const parts = folds ? splitReply(reply, hostDrawn, joinsRollup, foldEveryRun) : []
  const last = reply.at(-1)
  const said =
    cut && loadReply && last
      ? () => loadReply(replyOf(last).id)
      : reply.map(replyText).filter(Boolean).join('\n\n')
  return reply.map((_, i) => {
    const share = parts[i]
    return {
      continues: i > 0 || cut,
      continued: i < reply.length - 1,
      parts: share && (share.lead.length > 0 || share.cut > 0) ? share : undefined,
      said: i === reply.length - 1 ? said : undefined,
    }
  })
}

/** Floats over the thread like the jump pill, with its edge, shadow and focus
 *  ring, in the wash of the reader's own bubble. */
function PinnedPrompt({
  text,
  label,
  gutter,
  flush,
  onJump,
}: {
  text: string
  label: string
  gutter: number
  flush: boolean | undefined
  onJump: () => void
}) {
  return (
    <div
      className="chat-prompt-pin pointer-events-none absolute inset-x-0 top-0 z-20"
      style={{ right: gutter }}
    >
      <div
        className={cx(
          'mx-auto flex w-full max-w-[var(--chat-column,50rem)] justify-end px-4 py-2',
          !flush && 'sm:px-8',
        )}
      >
        <button
          type="button"
          aria-label={label}
          onClick={onJump}
          className="chat-composer pointer-events-auto flex min-w-0 max-w-[80%] cursor-pointer items-center rounded-full px-4 py-1.5 text-sm leading-5 reading-ink chat-ink"
        >
          <span className="min-w-0 truncate">{text}</span>
        </button>
      </div>
    </div>
  )
}

/** Ends each piece of a queued message's status line. The line reaches one
 *  separator past its right edge and clips it, so the separator ending each
 *  visual line is hidden: none dangles before actions that wrap below the
 *  status. The line's last piece takes a blank one. */
function QueueSeparator({ last }: { last: boolean }) {
  return (
    <span aria-hidden="true" className="w-5 shrink-0 text-center">
      {last ? null : '·'}
    </span>
  )
}

/** The line under a message that has not reached the model, along the bubble's edge. */
function StatusLine({ testId, children }: { testId: string; children: ReactNode }) {
  return (
    // Clips what reaches past the edge: the separator ending each line.
    // The padding keeps the actions' focus rings inside the clip.
    <div className="-m-0.5 overflow-hidden p-0.5">
      <div
        data-testid={testId}
        className="-mr-5 flex flex-wrap items-center justify-end gap-y-0.5 text-xs theme-muted-text"
      >
        {children}
      </div>
    </div>
  )
}

function UnsentIcon({ state }: { state: UnsentMessage['state'] }) {
  return state === 'failed' ? (
    <WarningIcon className="mr-2 h-3 w-3 shrink-0 text-(--theme-error-text)" />
  ) : (
    <UploadIcon className="mr-2 h-3 w-3 shrink-0" />
  )
}

/** Under a message of the conversation that has not gone, as the queue says it of its own. */
function UnsentStatus({
  unsent,
  onRetry,
  onEdit,
}: {
  unsent: UnsentMessage
  onRetry: (() => void) | undefined
  onEdit: (() => void) | undefined
}) {
  const { queue } = useChatConfig().strings
  const { common } = useStrings()
  const retry = unsent.state === 'failed' ? onRetry : undefined
  return (
    <StatusLine testId="unsent-status">
      <span className="flex items-center">
        <UnsentIcon state={unsent.state} />
        <span>{unsent.text}</span>
        <QueueSeparator last={!(retry || onEdit)} />
      </span>
      {(retry || onEdit) && (
        <span className="flex items-center whitespace-nowrap">
          {retry && (
            <QueueAction label={common.retry} last={!onEdit} onClick={retry}>
              {common.retry}
            </QueueAction>
          )}
          {onEdit && (
            <QueueAction label={queue.edit} last onClick={onEdit}>
              {queue.edit}
            </QueueAction>
          )}
        </span>
      )}
    </StatusLine>
  )
}

function QueueAction({
  label,
  hint,
  shortcut,
  busy,
  last,
  onClick,
  children,
}: {
  label: string
  busy?: boolean
  /** Says more about the action on hover and focus. */
  hint?: string | undefined
  /** Keys that do the same, shown beside the hint. */
  shortcut?: string | undefined
  last: boolean
  onClick: (() => void) | undefined
  children: ReactNode
}) {
  const button = (
    <button
      type="button"
      aria-label={busy ? undefined : label}
      aria-live={busy === undefined ? undefined : 'off'}
      aria-busy={busy || undefined}
      disabled={busy}
      onClick={onClick}
      className={cx(
        'rounded font-medium',
        busy
          ? 'inline-flex items-center gap-1.5'
          : 'underline-offset-2 hover:theme-text hover:underline',
      )}
    >
      {busy && <Loader inline decorative size={12} />}
      {children}
    </button>
  )
  return (
    <>
      {hint ? (
        <Tooltip content={hint} shortcut={shortcut} describesAnchor disabled={busy}>
          {button}
        </Tooltip>
      ) : (
        button
      )}
      <QueueSeparator last={last} />
    </>
  )
}

/** "Thinking (12s)" while it thinks, then how long it took. Its own component,
 *  so the clock re-renders only this label, not the list. */
function ThinkingLabel({
  startedAt,
  finalDuration,
}: {
  /** When the thinking under way began; unset once it ends. */
  startedAt: number | null | undefined
  /** How long it took, in milliseconds, once it has ended. */
  finalDuration: number | null
}) {
  const t = useChatConfig().strings.thinking
  const elapsed = useElapsed(startedAt)
  if (startedAt) {
    return elapsed ? `${t.label} (${formatDuration(elapsed)})` : t.ellipsis
  }
  return t.thoughtFor(formatDuration(finalDuration ?? 0))
}

/** The reply a host streams through a store: the one row that re-renders for each of its frames,
 *  following the bottom as it grows, as the list does for a reply it is given. */
const StoredReply = memo(function StoredReply({
  store,
  onDraw,
  ...props
}: { store: StreamingStore; onDraw: () => void } & Omit<
  ComponentProps<typeof ChatMessage>,
  'message'
>) {
  const message = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  // biome-ignore lint/correctness/useExhaustiveDependencies: follows each frame once it is drawn
  useLayoutEffect(() => {
    onDraw()
  }, [message, onDraw])
  return message && <ChatMessage message={message} {...props} />
})

/** A message waiting on the running turn. Memoized apart from the list, which
 *  re-renders for every streamed token while the queue waits under the reply. */
const QueuedMessage = memo(function QueuedMessage({
  message,
  allMessages,
  flush,
  attachmentDownloadUrl,
  onOpenAttachment,
  handedOver,
  delivery,
  unsent,
  onRetryUnsent,
  showStatus,
  grouped,
  stacked,
  onRemove,
  onEdit,
  onSendNow,
  sending,
  sendNowShortcut,
}: {
  message: Message
  allMessages: Message[]
  flush: boolean | undefined
  attachmentDownloadUrl: ((id: string) => string) | undefined
  onOpenAttachment: ComponentProps<typeof ChatMessage>['onOpenAttachment']
  /** Already given to the running turn, so sent and no longer removable. */
  handedOver: boolean
  delivery: QueueDelivery
  unsent: UnsentMessage | undefined
  onRetryUnsent: ((id: string) => void) | undefined
  showStatus: boolean
  /** In a queue that says its status once and offers Edit for all of it, so
   *  the message keeps no actions of its own. */
  grouped: boolean
  /** Sits just under the queued message before it. */
  stacked: boolean
  onRemove: ((id: string) => void) | undefined
  onEdit: (() => void) | undefined
  onSendNow: (() => void) | undefined
  sending: boolean
  sendNowShortcut: string | undefined
}) {
  const { queue } = useChatConfig().strings
  const { common } = useStrings()
  const showSendNow = sending || !!onSendNow
  const retry = unsent?.state === 'failed' ? onRetryUnsent : undefined
  const acts = showSendNow || retry || onEdit || onRemove
  return (
    // Waiting, not faded: full-contrast text in an outline rather than a
    // filled bubble, with a line saying when it reaches the model. One already
    // handed to the running turn is sent, so it is filled.
    <div data-queued="" className={cx('animate-chat-enter', !handedOver && 'chat-queued')}>
      <ChatMessage
        message={message}
        allMessages={allMessages}
        flush={flush}
        attachmentDownloadUrl={attachmentDownloadUrl}
        onOpenAttachment={onOpenAttachment}
        actions={!grouped}
        stacked={stacked}
        status={
          showStatus && (
            <StatusLine testId="queued-status">
              {!sending && (
                <span className="flex items-center">
                  {unsent ? (
                    <UnsentIcon state={unsent.state} />
                  ) : handedOver ? (
                    <CheckIcon className="mr-2 h-3 w-3 shrink-0" />
                  ) : (
                    <ClockIcon className="mr-2 h-3 w-3 shrink-0" />
                  )}
                  <span>
                    {unsent
                      ? unsent.text
                      : handedOver
                        ? queue.handedOver
                        : delivery === 'nextStep'
                          ? queue.waitingNextStep
                          : queue.waiting}
                  </span>
                  <QueueSeparator last={!acts} />
                </span>
              )}
              {/* Kept together, so a narrow line moves them below the status as one. */}
              {acts && (
                <span className="flex items-center whitespace-nowrap">
                  {retry && (
                    <QueueAction
                      label={common.retry}
                      last={!(showSendNow || onEdit || onRemove)}
                      onClick={() => retry(message.id)}
                    >
                      {common.retry}
                    </QueueAction>
                  )}
                  {showSendNow && (
                    <QueueAction
                      label={queue.sendNowLabel}
                      hint={queue.sendNowHint}
                      shortcut={sendNowShortcut}
                      busy={sending}
                      last={!(onEdit || onRemove)}
                      onClick={onSendNow}
                    >
                      {sending ? queue.sendingNow : queue.sendNow}
                    </QueueAction>
                  )}
                  {onEdit && (
                    <QueueAction label={queue.editLabel} last={!onRemove} onClick={onEdit}>
                      {queue.edit}
                    </QueueAction>
                  )}
                  {onRemove && (
                    <QueueAction label={queue.remove} last onClick={() => onRemove(message.id)}>
                      {common.remove}
                    </QueueAction>
                  )}
                </span>
              )}
            </StatusLine>
          )
        }
      />
    </div>
  )
})

// The list's optional props arrive here as possibly undefined.
type Passed<T> = { [K in keyof T]-?: T[K] | undefined }

type MessageRowsProps = Pick<ChatMessageListProps, 'messages' | 'allMessages'> &
  Passed<
    Pick<
      ChatMessageListProps,
      | 'messages'
      | 'allMessages'
      | 'flush'
      | 'foldEveryRun'
      | 'editingMessageId'
      | 'showAuthor'
      | 'currentUsername'
      | 'onNavigateBranch'
      | 'onEditMessage'
      | 'onSaveEdit'
      | 'onCancelEdit'
      | 'onRegenerateMessage'
      | 'onRetryMessage'
      | 'onOpenReasoning'
      | 'onApprovalAnswer'
      | 'messageActions'
    >
  > & {
    /** Every message of the conversation, of which `messages` are those drawn. */
    conversation: Message[]
    /** The drawn messages reach the conversation's end, so its last is among them. */
    attached: boolean
    /** A reply is being written below these, so none of them is the latest. */
    streaming: boolean
    /** Marks each prompt for the pin to find and return to. */
    prompts: boolean
    /** Where each message of a reply that continues across messages stands in it. */
    seams: ReadonlyMap<string, ReplySeam>
    attachmentDownloadUrl: ((id: string) => string) | undefined
    onOpenAttachment: ComponentProps<typeof ChatMessage>['onOpenAttachment']
    /** The messages the queue showed at the last commit. */
    queuedIds?: RefObject<ReadonlySet<string>> | undefined
    /** Holds something while a message is being sent. */
    sent?: RefObject<unknown> | undefined
    unsent?: ReadonlyMap<string, UnsentMessage> | undefined
    onRetryUnsent?: ((id: string) => void) | undefined
    onEditUnsent?: (() => void) | undefined
  }

/** The conversation so far. Memoized apart from the list, which re-renders
 *  for every streamed token, so a long conversation is not walked per token. */
const MessageRows = memo(function MessageRows({
  messages,
  conversation,
  attached,
  allMessages,
  streaming,
  prompts,
  seams,
  flush,
  foldEveryRun,
  editingMessageId,
  showAuthor,
  currentUsername,
  attachmentDownloadUrl,
  onOpenAttachment,
  onNavigateBranch,
  onEditMessage,
  onSaveEdit,
  onCancelEdit,
  onRegenerateMessage,
  onRetryMessage,
  onOpenReasoning,
  onApprovalAnswer,
  messageActions,
  queuedIds,
  sent,
  unsent,
  onRetryUnsent,
  onEditUnsent,
}: MessageRowsProps) {
  // Rows enter with a short animation only when they are new to the
  // conversation; one loaded or switched to appears at once, and so do the
  // turns drawn again as the reader scrolls back to them. The ids the
  // conversation had at the last commit decide it, read here and written
  // after commit, so a render React repeats or discards changes nothing.
  const knownRef = useRef<ReadonlySet<string>>(new Set())
  const wasStreamingRef = useRef(streaming)
  const known = knownRef.current
  // Rows drawn above the first that showed are earlier turns, not new ones:
  // the rest of a conversation the host gave its end of first among them.
  const firstKnown = known.size > 0 ? messages.findIndex((m) => known.has(rowKey(m))) : -1
  // A conversation's first message has none before it to be new after, but for being sent here.
  const appended = firstKnown >= 0 || (known.size === 0 && !!sent?.current)
  // Rows still entering keep their animation through a render that comes meanwhile, such as the
  // one that says the message was accepted.
  const enteringRef = useRef(new Set<string>())
  // The reply that just finished streaming was already on screen as the
  // streaming row; it takes that row's place without entering again.
  const streamFinished = wasStreamingRef.current && !streaming
  const enters = (message: Message, i: number) =>
    enteringRef.current.has(rowKey(message)) ||
    (appended &&
      i > firstKnown &&
      !known.has(rowKey(message)) &&
      !queuedIds?.current.has(rowKey(message)) &&
      !(streamFinished && message.role === 'assistant'))
  useLayoutEffect(() => {
    // Read before the ids below change what is new. One let go of as it entered is not kept.
    // With less motion asked for none animates, so none would say when it ends.
    enteringRef.current = new Set(prefersReducedMotion() ? [] : messages.filter(enters).map(rowKey))
    knownRef.current = new Set(conversation.map(rowKey))
    wasStreamingRef.current = streaming
  })

  // Pseudo messages render nothing, so the latest is the last one that shows,
  // and only once the window reaches the conversation's end.
  const lastIndex = attached ? messages.findLastIndex((m) => !m.pseudo) : -1
  return messages.map((message, i) => {
    // Recorded blocks flagged by an agent adapter are not the human
    // speaking; unflagged messages are untouched.
    if (message.pseudo) {
      return null
    }
    const note = unsent?.get(message.id)
    // Every prompt marks its turn, text or not: a turn opened by a picture
    // alone hides the pin rather than leaving the previous turn's prompt there.
    const prompt = prompts && message.role === 'user'
    return (
      <div
        key={rowKey(message)}
        data-row={message.id}
        className={
          cx(enters(message, i) && 'animate-chat-enter', prompt && 'outline-none') || undefined
        }
        onAnimationEnd={(e) => {
          if (e.target === e.currentTarget) {
            enteringRef.current.delete(rowKey(message))
          }
        }}
        {...(prompt ? { 'data-prompt': message.id, tabIndex: -1 } : {})}
      >
        <ChatMessage
          message={message}
          allMessages={allMessages}
          flush={flush}
          foldEveryRun={foldEveryRun}
          latest={i === lastIndex && !streaming}
          isEditing={editingMessageId === message.id}
          showAuthor={showAuthor}
          currentUsername={currentUsername}
          attachmentDownloadUrl={attachmentDownloadUrl}
          onOpenAttachment={onOpenAttachment}
          onNavigateBranch={onNavigateBranch}
          onEdit={onEditMessage}
          onSaveEdit={onSaveEdit}
          onCancelEdit={onCancelEdit}
          onRegenerate={onRegenerateMessage}
          onRetry={onRetryMessage}
          onOpenReasoning={onOpenReasoning}
          onApprovalAnswer={onApprovalAnswer}
          messageActions={messageActions}
          seam={seams.get(message.id)}
          status={
            note && (
              <UnsentStatus
                unsent={note}
                onRetry={onRetryUnsent && (() => onRetryUnsent(message.id))}
                onEdit={onEditUnsent}
              />
            )
          }
        />
      </div>
    )
  })
})
