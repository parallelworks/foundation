import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useClosingValue } from '../../components/useClosingValue'
import { useChatConfig } from '../core/config'
import type { AttachmentRef, ChatMessage, StreamingStore } from '../types'
import AttachmentImageViewer, { type ViewableImage } from './AttachmentImageViewer'
import { viewableImage } from './viewableImage'

type FindThumbnail = () => HTMLElement | null | undefined

/** Opens an image among all of the transcript's, or answers false when it isn't one of them. */
type OpenTranscriptImage = (attachment: AttachmentRef, thumbnail: FindThumbnail) => boolean

const OpenTranscriptImageContext = createContext<OpenTranscriptImage | undefined>(undefined)

/** Undefined outside a transcript, where a message's images step only among themselves. */
export function useOpenTranscriptImage(): OpenTranscriptImage | undefined {
  return useContext(OpenTranscriptImageContext)
}

interface TranscriptImage extends ViewableImage {
  /** Its place: its message, and where in it. */
  id: string
  attachment: AttachmentRef
}

/** The image shown: its place, and its attachment's id for when its message takes another name,
 *  as a reply does once it is written. */
interface Viewing {
  place: string
  attachmentId: string
}

const NO_IMAGES: TranscriptImage[] = []
const notStreaming = () => () => {}
const noReply = () => null

/** Each attachment a message draws an image for, by its place, in the order they show. */
function drawnAttachments(
  message: ChatMessage,
  hostOpensSent: boolean,
): { id: string; attachment: AttachmentRef }[] {
  const row = message.rowId ?? message.id
  const returned = (message.parts ?? []).flatMap((part, p) =>
    part.kind === 'image'
      ? part.images.map((attachment, i) => ({ id: `${row}/part-${p}/${i}`, attachment }))
      : [],
  )
  const sent = hostOpensSent
    ? []
    : (message.attachments ?? []).map((attachment, i) => ({ id: `${row}/sent/${i}`, attachment }))
  return [...returned, ...sent]
}

function indexOfViewing(images: TranscriptImage[], { place, attachmentId }: Viewing): number {
  const at = images.findIndex((image) => image.id === place)
  if (at >= 0 && images[at]?.attachment.id === attachmentId) {
    return at
  }
  // Its message was renamed, or, failing that, the file in its place was, as by its upload.
  const renamed = images.findLastIndex((image) => image.attachment.id === attachmentId)
  return renamed >= 0 ? renamed : at
}

/** One viewer for every image in a transcript, read from its messages rather than its rows: a
 *  long conversation draws only those near the view. */
export function TranscriptImages({
  messages,
  reply,
  streamingStore,
  queued,
  downloadUrl,
  hostOpensSent,
  children,
}: {
  messages: readonly ChatMessage[]
  /** What is being written, below the messages. */
  reply: readonly (ChatMessage | null)[]
  streamingStore: StreamingStore | undefined
  /** The messages waiting below the reply. */
  queued: readonly ChatMessage[]
  downloadUrl: ((id: string) => string) | undefined
  /** The host opens a message's own attachments itself, so only those that calls returned open here. */
  hostOpensSent: boolean
  children: ReactNode
}) {
  const { unnamedImage } = useChatConfig().strings.attachmentManager
  const [viewing, setViewing] = useState<Viewing | null>(null)
  const open = viewing !== null
  const thumbnail = useRef<FindThumbnail | undefined>(undefined)
  // Follows the reply's frames only while the viewer shows.
  const stored = useSyncExternalStore(
    open && streamingStore ? streamingStore.subscribe : notStreaming,
    open && streamingStore ? streamingStore.getSnapshot : noReply,
    noReply,
  )
  const read = useCallback(
    (storedReply: ChatMessage | null): TranscriptImage[] =>
      [...messages, ...reply, storedReply, ...queued].flatMap((message) =>
        !message || message.pseudo
          ? []
          : drawnAttachments(message, hostOpensSent).flatMap(({ id, attachment }) => {
              const image = viewableImage(attachment, downloadUrl, unnamedImage)
              return image ? [{ ...image, id, attachment }] : []
            }),
      ),
    [messages, reply, queued, downloadUrl, hostOpensSent, unnamedImage],
  )
  const current = useMemo(() => (open ? read(stored) : null), [open, read, stored])
  const images = useClosingValue(current) ?? NO_IMAGES
  const index = current && viewing ? indexOfViewing(current, viewing) : -1
  // An image that left and came back must not open the viewer again.
  if (viewing && index < 0) {
    setViewing(null)
  }

  const latest = useRef(() => NO_IMAGES)
  useLayoutEffect(() => {
    latest.current = () => read(streamingStore?.getSnapshot() ?? null)
  })
  const show = useCallback((image: TranscriptImage | undefined) => {
    setViewing(image ? { place: image.id, attachmentId: image.attachment.id } : null)
  }, [])
  // The same function for the transcript's life, so no row draws again for it.
  const openImage = useCallback<OpenTranscriptImage>(
    (attachment, findThumbnail) => {
      const image = latest.current().find((candidate) => candidate.attachment === attachment)
      if (!image) {
        return false
      }
      thumbnail.current = findThumbnail
      show(image)
      return true
    },
    [show],
  )
  return (
    <OpenTranscriptImageContext value={openImage}>
      {children}
      <AttachmentImageViewer
        images={images}
        index={index < 0 ? null : index}
        onIndexChange={(next) => show(images[next])}
        onClose={() => setViewing(null)}
        // Where the reader was, not the last image stepped to, which may be screens away.
        returnFocusTo={() => thumbnail.current?.()}
      />
    </OpenTranscriptImageContext>
  )
}
