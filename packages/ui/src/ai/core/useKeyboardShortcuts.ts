import { useCallback, useEffect, useRef } from 'react'
import { useStrings } from '../../components/Provider'
import { toast } from '../../components/Toast'
import { writeClipboard } from '../../components/useCopy'
import type { ChatMessage } from '../types'
import { isMac } from '../utils'
import { useChat } from './ChatProvider'
import { useChatConfig } from './config'
import { FOCUS_SIDEBAR_SEARCH_EVENT } from './events'

/** What a reply said: its content, or for a reply that is a parts timeline
 *  (an agent's turn), its text parts. */
export function replyText(message: ChatMessage): string {
  if (message.content) {
    return message.content
  }
  return (message.parts ?? [])
    .flatMap((p) => (p.kind === 'text' && p.text.trim() ? [p.text.trim()] : []))
    .join('\n\n')
}

/** Loads the start of the reply a message ends and resolves to all it said,
 *  for a reply whose start is not among the messages yet. */
export type LoadReply = (messageId: string) => Promise<string>

/** Where the reply the message at `at` is in starts: at the first of the
 *  messages that continue one another back from it. */
function replyStart(messages: ChatMessage[], at: number): number {
  let start = at
  while (start > 0 && messages[start]?.continues) {
    start--
  }
  return start
}

/** Where the reply the message at `at` is in ends, after the messages that continue it. */
function replyEnd(messages: ChatMessage[], at: number): number {
  let end = at + 1
  while (messages[end]?.continues) {
    end++
  }
  return end
}

function saidIn(messages: ChatMessage[], start: number, end: number): string {
  return messages.slice(start, end).map(replyText).filter(Boolean).join('\n\n')
}

/** What the reply a message is in said, across the messages that continue one
 *  another: a reply a host split, such as where a page of history starts. */
export function wholeReplyText(messages: ChatMessage[], messageId: string): string {
  const at = messages.findIndex((m) => m.id === messageId)
  return at === -1 ? '' : saidIn(messages, replyStart(messages, at), replyEnd(messages, at))
}

/** The last reply's text, or null when there is none. Given loadReply, a last
 *  reply whose start is not among the messages resolves to all of it once the
 *  host has loaded it. */
export function lastAssistantContent(messages: ChatMessage[]): string | null
export function lastAssistantContent(
  messages: ChatMessage[],
  loadReply: LoadReply | undefined,
): string | null | Promise<string>
export function lastAssistantContent(
  messages: ChatMessage[],
  loadReply?: LoadReply,
): string | null | Promise<string> {
  for (let at = messages.length - 1; at >= 0; at--) {
    const m = messages[at] as ChatMessage
    if (m.role !== 'assistant') {
      continue
    }
    const start = replyStart(messages, at)
    if (loadReply && start === 0 && messages[0]?.continues) {
      return loadReply(m.id)
    }
    const text = saidIn(messages, start, at + 1)
    if (text) {
      return text
    }
    at = start
  }
  return null
}

export function lastUserMessage(messages: ChatMessage[]): ChatMessage | null {
  return messages.findLast((m) => m.role === 'user') ?? null
}

/** The conversation shortcuts wherever a conversation or session shows:
 *  Cmd/Ctrl+Shift+O starts a new one, +C copies the last reply, +F searches. */
export function useConversationShortcuts({
  enabled = true,
  onNew,
  lastReply,
  onSearch,
}: {
  enabled?: boolean
  onNew: () => void
  /** The last reply's text, or null when there is none. A promise holds the
   *  copy until the host has loaded the reply, such as with lastAssistantContent's loadReply. */
  lastReply: () => string | null | Promise<string | null>
  onSearch: () => void
}) {
  const { common } = useStrings()
  const { chrome: t } = useChatConfig().strings
  // The latest handlers, so the listener needn't come and go with each render.
  const handlers = useRef({ onNew, lastReply, onSearch })
  handlers.current = { onNew, lastReply, onSearch }

  const copyLastReply = useCallback(async () => {
    const reply = handlers.current.lastReply()
    if (!reply) {
      toast.info(t.noResponseToCopy)
      return
    }
    let none = false
    const text =
      typeof reply === 'string'
        ? reply
        : reply.then((said) => {
            if (!said) {
              none = true
              throw new Error('no reply')
            }
            return said
          })
    try {
      await writeClipboard(text)
      toast.success(common.copiedToClipboard)
    } catch {
      if (none) {
        toast.info(t.noResponseToCopy)
      } else {
        toast.error(common.copyFailed)
      }
    }
  }, [common, t])

  useEffect(() => {
    if (!enabled) {
      return
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      const cmdKey = isMac() ? e.metaKey : e.ctrlKey
      if (!cmdKey || !e.shiftKey) {
        return
      }
      if (e.key === 'O') {
        e.preventDefault()
        handlers.current.onNew()
      } else if (e.key === 'C') {
        e.preventDefault()
        void copyLastReply()
      } else if (e.key === 'F') {
        e.preventDefault()
        handlers.current.onSearch()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [enabled, copyLastReply])

  return { copyLastReply }
}

interface UseKeyboardShortcutsOptions {
  enabled?: boolean
}

/** The conversation shortcuts for the chat provider's conversations; search
 *  focuses the sidebar's, or whatever answers the focus event. */
export function useKeyboardShortcuts(options: UseKeyboardShortcutsOptions = {}) {
  const { enabled = true } = options
  const { currentConversation, isStreaming, stopStreaming, clearCurrentConversation, navigation } =
    useChat()

  const getLastAssistantMessage = useCallback(
    () => lastAssistantContent(currentConversation?.messages ?? []),
    [currentConversation?.messages],
  )

  const getLastUserMessage = useCallback(
    () => lastUserMessage(currentConversation?.messages ?? []),
    [currentConversation?.messages],
  )

  const handleNewConversation = useCallback(() => {
    clearCurrentConversation()
    navigation.toNewChat()
  }, [clearCurrentConversation, navigation])

  const handleStopGeneration = useCallback(() => {
    if (isStreaming) {
      stopStreaming()
    }
  }, [isStreaming, stopStreaming])

  const { copyLastReply } = useConversationShortcuts({
    enabled,
    onNew: handleNewConversation,
    lastReply: getLastAssistantMessage,
    onSearch: () => document.dispatchEvent(new Event(FOCUS_SIDEBAR_SEARCH_EVENT)),
  })

  return {
    getLastUserMessage,
    getLastAssistantMessage,
    handleNewConversation,
    handleCopyLastResponse: copyLastReply,
    handleStopGeneration,
  }
}

/** Escape pressed in a dialog, a drawer, a menu or an open list closes that
 *  layer and nothing else. Those layers dismiss from a listener on the
 *  document too, so stopping propagation can't keep the event from here. */
export function escapeClosesLayer(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    (target.matches('[aria-expanded="true"]') ||
      !!target.closest('[role="dialog"], [role="alertdialog"], [role="menu"]'))
  )
}
