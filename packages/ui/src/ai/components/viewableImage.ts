import { safeUrl } from '../../safeUrl'
import type { AttachmentRef } from '../types'
import type { ViewableImage } from './AttachmentImageViewer'

/** A small file can be its own preview, which leaves nothing larger to load. */
function isOwnPreview({ previewUrl, size }: AttachmentRef): boolean {
  const base64 = previewUrl?.match(/^data:[^,]*;base64,([^=]*)/)?.[1]
  return base64 !== undefined && Math.floor((base64.length * 3) / 4) === size
}

/** Where an attachment downloads from, when the host has a place for it. */
export function attachmentUrl(
  { id }: AttachmentRef,
  downloadUrl: ((id: string) => string) | undefined,
): string | undefined {
  return id && downloadUrl ? downloadUrl(id) : undefined
}

/** An attachment as the image viewer shows it, or undefined when it has no picture to show. */
export function viewableImage(
  attachment: AttachmentRef,
  downloadUrl: ((id: string) => string) | undefined,
  unnamed: string,
): ViewableImage | undefined {
  if (!attachment.contentType?.startsWith('image/')) {
    return undefined
  }
  const url = attachmentUrl(attachment, downloadUrl)
  // An image shows from any URL the host gives, since loading one runs nothing.
  // The preview is only ever an image's source, so a data: URL suits it.
  const src = attachment.previewUrl || url
  if (!src) {
    return undefined
  }
  return {
    name: attachment.filename || unnamed,
    filename: attachment.filename,
    src,
    fullUrl: isOwnPreview(attachment) ? undefined : url,
    href: safeUrl(url),
  }
}
