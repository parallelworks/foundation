import type { ChatMessage as Message, MessagePart } from '../types'

// A reply of more parts than SLICE_AT is drawn as slices of about SLICE_PARTS parts that continue
// one another, each a row the list draws and lets go of on its own: a turn of a thousand calls is
// otherwise one row fifty screens tall, drawn whole to show its last lines.
export const SLICE_AT = 100
export const SLICE_PARTS = 50

const slicesOf = new WeakMap<Message, Message[]>()
const replies = new WeakMap<Message, Message>()
// A slice by its first part, so a reply that grows keeps the slices before its last as they were:
// their rows stay memoized, and what a search read of them stays read.
const byFirstPart = new WeakMap<MessagePart, Message>()

function long(message: Message): boolean {
  return (
    message.role === 'assistant' &&
    !message.content &&
    !message.pseudo &&
    (message.parts?.length ?? 0) > SLICE_AT
  )
}

/** Where each slice starts: every SLICE_PARTS parts, past an approval so it stays with its call. */
function starts(parts: MessagePart[]): number[] {
  const at = [0]
  for (let i = SLICE_PARTS; i < parts.length; i += SLICE_PARTS) {
    while (i < parts.length && parts[i]?.kind === 'approval') {
      i++
    }
    if (i < parts.length) {
      at.push(i)
    }
  }
  return at
}

function sameParts(a: MessagePart[] | null | undefined, b: MessagePart[]): boolean {
  return a?.length === b.length && a.every((part, i) => part === b[i])
}

function slice(message: Message): Message[] {
  const known = slicesOf.get(message)
  if (known) {
    return known
  }
  const parts = message.parts ?? []
  const at = starts(parts)
  // What the reply ends with is said once, under its last slice.
  const { error: _error, retryAt: _retryAt, stopped: _stopped, ...rest } = message
  const slices = at.map((from, k): Message => {
    const last = k === at.length - 1
    const share = parts.slice(from, at[k + 1] ?? parts.length)
    // The first keeps the reply's id, so its row is the one the reply had before it grew long.
    const id = k === 0 ? message.id : `${message.id}::${k}`
    const first = share[0]
    const kept = !last && first ? byFirstPart.get(first) : undefined
    const drawn =
      kept && kept.id === id && sameParts(kept.parts, share)
        ? kept
        : { ...(last ? message : rest), id, parts: share, ...(k > 0 ? { continues: true } : {}) }
    if (first) {
      byFirstPart.set(first, drawn)
    }
    replies.set(drawn, message)
    return drawn
  })
  slicesOf.set(message, slices)
  return slices
}

/** The messages as the list draws them: a long reply as slices that continue one another. The
 *  same messages give the same slices, so the list and a search of it see the same ones. */
export function sliceReplies(messages: Message[]): Message[] {
  return messages.some(long) ? messages.flatMap((m) => (long(m) ? slice(m) : [m])) : messages
}

/** The reply a slice was cut from, as the host gave it, or the message itself. */
export function replyOf(message: Message): Message {
  return replies.get(message) ?? message
}

/** A slice after a long reply's first: a row the list may start or end what it draws at. */
export function laterSlice(message: Message | undefined): boolean {
  return !!message && replies.has(message) && replies.get(message)?.id !== message.id
}
