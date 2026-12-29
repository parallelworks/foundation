import {
  type ComponentType,
  createContext,
  type MouseEventHandler,
  type ReactNode,
  useContext,
} from 'react'
import type { Components } from 'streamdown'
import { AppLink } from '../../components/AppLink'
import { type ChatStrings, defaultChatStrings } from '../strings'
import type {
  ApprovalAnswerValue,
  ApprovalPart,
  ChatLinkTarget,
  ChatMessage,
  CspKind,
  MessagePart,
  MessagePartKind,
  ToolCallPart,
  ToolPresentation,
} from '../types'

// What a part renderer receives; host overrides via slots.partRenderers get
// the same props as the built-ins.
/** Takes the reader's answer to an approval. Where it returns a promise, the approval shows the
 *  answer as on its way, with its controls off, until the promise settles; anything else it
 *  returns is ignored. */
export type ApprovalAnswerHandler = (id: string, answer: ApprovalAnswerValue) => unknown

export interface PartRendererProps {
  part: MessagePart
  message: ChatMessage
  isStreaming?: boolean
  onApprovalAnswer?: ApprovalAnswerHandler
}

// What a host's renderer for one tool receives. It draws under the call's
// standard row, in place of its summary, and owns the call's approval: the
// approval part it would otherwise get is passed here instead.
export interface ToolRendererProps {
  part: ToolCallPart
  approval?: ApprovalPart
  message: ChatMessage
  isStreaming?: boolean
  /** Absent when the reader may not answer, such as a call someone else asked for. */
  onApprovalAnswer?: ApprovalAnswerHandler
}

// What a host's footer for one tool receives. It draws under everything the
// call shows, beside the package's own drawing rather than in place of it.
export interface ToolFooterProps {
  part: ToolCallPart
  message: ChatMessage
}

export interface ChatLinkProps {
  target: ChatLinkTarget
  className?: string
  title?: string
  onClick?: MouseEventHandler
  children: ReactNode
}

function hrefFor(target: ChatLinkTarget): string {
  switch (target.kind) {
    case 'conversation':
      return `/chat/${target.id}`
    case 'newChat':
      return '/chat'
    case 'attachments':
      return '/chat/attachments'
    case 'external':
      return target.href
  }
}

// Through the UI provider's link, so a host that binds only its router there
// still routes the chat client-side.
function DefaultLink({ target, className, title, onClick, children }: ChatLinkProps) {
  return (
    <AppLink href={hrefFor(target)} className={className} title={title} onClick={onClick}>
      {children}
    </AppLink>
  )
}

export interface ChatUIConfig {
  LinkComponent?: ComponentType<ChatLinkProps>
  // Absent links hide their UI affordances.
  extraLinks?: {
    connectTools?: string
    manageProviders?: string
    addProvider?: string
    providerSettings?: (owner: string, name: string) => string
  }
  slots?: {
    // Rendered under the composer next to the model selector, e.g. a usage meter.
    composerUsage?: ReactNode
    // Icon for cloud-platform provider kinds the package has no logo for.
    providerIcon?: (cspKind: CspKind, className?: string) => ReactNode
    // Per-kind overrides for agent-transcript part rendering; unlisted kinds
    // use the built-in renderers.
    partRenderers?: Partial<Record<MessagePartKind, ComponentType<PartRendererProps>>>
    // Per-tool drawings, by tool name, such as a live card for a host's own
    // platform tools.
    toolRenderers?: Record<string, ComponentType<ToolRendererProps>>
    // Per-tool lines under a call, by tool name, such as an offer to move a
    // running command to the background. Unlike a renderer, a footer leaves
    // the call to the built-in drawing, so its calls still fold into runs.
    toolFooters?: Record<string, ComponentType<ToolFooterProps>>
    // Words for a host's own tool calls in place of the raw call; a call it
    // returns nothing for is shown as the call itself.
    // The transcript supplies its message; an activity label may omit it.
    toolPresentation?: (part: ToolCallPart, message?: ChatMessage) => ToolPresentation | undefined
  }
  strings?: {
    [S in keyof ChatStrings]?: Partial<ChatStrings[S]>
  }
  // Per-tag overrides for rendered markdown (host wins per tag; the built-in
  // safe-link `a` override applies unless the host overrides `a` itself).
  markdownComponents?: Components
  suggestedPrompts?: string[]
  // Emoji by shortcode, without colons, which the composer completes as a
  // `:shortcode:` is typed. Without it the composer offers none.
  emojiShortcodes?: Readonly<Record<string, string>>
}

export interface ResolvedChatConfig {
  readerId?: string
  LinkComponent: ComponentType<ChatLinkProps>
  extraLinks: NonNullable<ChatUIConfig['extraLinks']>
  slots: NonNullable<ChatUIConfig['slots']>
  strings: ChatStrings
  markdownComponents?: Components
  suggestedPrompts?: string[]
  emojiShortcodes?: Readonly<Record<string, string>>
}

function resolveStrings(overrides?: ChatUIConfig['strings']): ChatStrings {
  const merged = {} as ChatStrings
  for (const key of Object.keys(defaultChatStrings) as (keyof ChatStrings)[]) {
    // biome-ignore lint/suspicious/noExplicitAny: per-group shallow merge over defaults, retyped by the return
    ;(merged as any)[key] = { ...defaultChatStrings[key], ...overrides?.[key] }
  }
  return merged
}

export function resolveChatConfig(config?: ChatUIConfig): ResolvedChatConfig {
  return {
    LinkComponent: config?.LinkComponent ?? DefaultLink,
    extraLinks: config?.extraLinks ?? {},
    slots: config?.slots ?? {},
    // resolveStrings iterates defaultChatStrings, so every group — including
    // ones added later like `queue` — merges without a per-group entry here.
    strings: resolveStrings(config?.strings),
    ...(config?.markdownComponents ? { markdownComponents: config.markdownComponents } : {}),
    ...(config?.suggestedPrompts ? { suggestedPrompts: config.suggestedPrompts } : {}),
    ...(config?.emojiShortcodes ? { emojiShortcodes: config.emojiShortcodes } : {}),
  }
}

const ChatConfigContext = createContext<ResolvedChatConfig>(resolveChatConfig())

export const ChatConfigProvider = ChatConfigContext.Provider

export function useChatConfig(): ResolvedChatConfig {
  return useContext(ChatConfigContext)
}
