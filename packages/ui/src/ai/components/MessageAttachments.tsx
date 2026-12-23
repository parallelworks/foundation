import {
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'
import { isPlainClick } from '../../components/AppLink'
import { cx } from '../../cx'
import { formatBytes } from '../../format'
import { DownloadIcon, FileIcon } from '../../icons'
import { safeUrl } from '../../safeUrl'
import { useChatConfig } from '../core/config'
import type { AttachmentRef } from '../types'
import AttachmentImageViewer, { type ViewableImage } from './AttachmentImageViewer'
import { thumbnailProps, useImageUploads } from './ImageUploadProgress'

const chipClasses =
  'inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg bg-(--theme-muted-panel-bg)'

/** A small file can be its own preview, which leaves nothing larger to load. */
function isOwnPreview({ previewUrl, size }: AttachmentRef): boolean {
  const base64 = previewUrl?.match(/^data:[^,]*;base64,([^=]*)/)?.[1]
  return base64 !== undefined && Math.floor((base64.length * 3) / 4) === size
}

// The longest side a thumbnail draws at: the `max-h` and `max-w` of its image.
const THUMBNAIL_MAX = 200

/** The size a thumbnail draws at, for a preview whose size is known: its own, scaled down to
 *  fit. An image holds no room until it loads, so without it a message's pictures all sit in
 *  or near the view at first, where a browser loads every one of them at once, and the
 *  conversation moves as each arrives. */
function thumbnailSize({ previewWidth: width, previewHeight: height }: AttachmentRef) {
  if (!width || !height || width < 0 || height < 0) {
    return undefined
  }
  const scale = Math.min(1, THUMBNAIL_MAX / width, THUMBNAIL_MAX / height)
  return { width: width * scale, height: height * scale }
}

/** A picture that stays drawn while its source changes, as it does when an uploaded file takes the
 *  place of the one the reader picked: the new one is drawn once it has decoded, never a blank.
 *  `drawn` keeps what it shows by its place, for the element that takes over when the picture
 *  becomes a link: a browser draws a source the page already shows at once. */
function Thumbnail({
  src,
  alt,
  place,
  drawn,
  ...props
}: ComponentProps<'img'> & {
  src: string | undefined
  alt: string
  place: string
  drawn: Map<string, string | undefined>
}) {
  const [shown, setShown] = useState(() => drawn.get(place) ?? src)
  useEffect(() => {
    drawn.set(place, shown)
    // By now the element that takes over, if any does, has read it.
    return () => {
      drawn.delete(place)
    }
  }, [drawn, place, shown])
  useEffect(() => {
    if (src === shown) {
      return
    }
    let current = true
    const swap = () => {
      if (current) {
        setShown(src)
      }
    }
    const next = new Image()
    next.src = src ?? ''
    // Without decode, as in a page a test draws, it is swapped as it is.
    Promise.resolve(next.decode?.()).then(swap, swap)
    return () => {
      current = false
    }
  }, [src, shown])
  return <img {...props} src={shown} alt={alt} />
}

/** The files sent with a message. One the reader can download is a link to
 *  it, so it can be saved or opened in a new tab like any other; a host that
 *  previews attachments takes the plain click, and without one a picture opens
 *  larger in the page. */
export default function MessageAttachments({
  attachments,
  downloadUrl,
  onOpen,
  className,
}: {
  attachments: AttachmentRef[]
  downloadUrl?: ((id: string) => string) | undefined
  onOpen?: ((attachment: AttachmentRef) => void) | undefined
  className?: string | undefined
}) {
  const t = useChatConfig().strings.attachmentManager
  const uploads = useImageUploads()
  const [viewing, setViewing] = useState<number | null>(null)
  const [drawn] = useState(() => new Map<string, string | undefined>())
  const thumbnails = useRef(new Map<number, HTMLElement>())
  // Without a host viewer, the message's pictures open in the page's own.
  const images: ViewableImage[] = []
  const items = attachments.map((att, i) => {
    const isImage = att.contentType?.startsWith('image/')
    const name = att.filename || (isImage ? t.unnamedImage : t.unnamedFile)
    const url = att.id && downloadUrl ? downloadUrl(att.id) : undefined
    // Only a URL that cannot run script becomes a link; an image still
    // shows from any URL the host gives, since loading one runs nothing.
    // The preview is only ever an image's source, so a data: URL suits it.
    const href = safeUrl(url)
    const src = isImage ? att.previewUrl || url : undefined
    const fullUrl = isOwnPreview(att) ? undefined : url
    const viewer =
      src && !onOpen ? images.push({ name, filename: att.filename, src, fullUrl, href }) - 1 : -1
    // A message's files keep their order, so each is known by its place among them: once it
    // uploads, the host names it by another id, and the picture on screen is still the same one.
    const place = `${i}/${attachments.length}`
    return { place, att, name, href, src, viewer }
  })
  return (
    // Top-aligned: a chip beside a thumbnail keeps its own height.
    <div className={cx('mt-3 flex flex-wrap items-start gap-2', className)}>
      {items.map(({ place, att, name, href, src, viewer }) => {
        const thumbnail = Boolean(src)
        const open = onOpen ? () => onOpen(att) : viewer >= 0 ? () => setViewing(viewer) : undefined
        const keepThumbnail = (element: HTMLElement | null) => {
          if (viewer < 0) {
            return
          }
          if (element) {
            thumbnails.current.set(viewer, element)
          } else {
            thumbnails.current.delete(viewer)
          }
        }
        const body: ReactNode = thumbnail ? (
          <Thumbnail
            place={place}
            drawn={drawn}
            src={src}
            alt={name}
            className="max-h-[200px] max-w-[200px] object-cover"
            style={src === att.previewUrl ? thumbnailSize(att) : undefined}
            loading="lazy"
          />
        ) : (
          <>
            <FileIcon aria-hidden="true" className="h-3.5 w-3.5 flex-shrink-0" />
            <span className="max-w-[150px] truncate">{name}</span>
            {att.size ? <span className="theme-muted-text">({formatBytes(att.size)})</span> : null}
            {href && <DownloadIcon aria-hidden="true" className="h-3 w-3 flex-shrink-0" />}
          </>
        )
        const className = thumbnail
          ? 'block overflow-hidden rounded-lg border theme-border'
          : cx(
              chipClasses,
              !href && 'theme-muted-text',
              (href || onOpen) && 'transition-colors hover:theme-hover',
            )

        const props = thumbnailProps(className, thumbnail ? uploads?.get(att.id) : undefined)
        if (href) {
          return (
            <a
              key={place}
              ref={keepThumbnail}
              href={href}
              download={att.filename || true}
              onClick={(e: MouseEvent) => {
                if (open && isPlainClick(e)) {
                  e.preventDefault()
                  open()
                }
              }}
              {...props}
            >
              {body}
            </a>
          )
        }
        if (open) {
          return (
            <button
              key={place}
              ref={keepThumbnail}
              type="button"
              onClick={open}
              aria-label={thumbnail ? undefined : t.open(name)}
              {...props}
            >
              {body}
            </button>
          )
        }
        return (
          <span key={place} className={className}>
            {body}
          </span>
        )
      })}
      {images.length > 0 && (
        <AttachmentImageViewer
          images={images}
          index={viewing !== null && viewing < images.length ? viewing : null}
          onIndexChange={setViewing}
          onClose={() => setViewing(null)}
          returnFocusTo={(index) => thumbnails.current.get(index)}
        />
      )}
    </div>
  )
}
