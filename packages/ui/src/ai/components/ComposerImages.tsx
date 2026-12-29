import { useRef, useState } from 'react'
import { CloseIcon } from '../../icons'
import { useChatConfig } from '../core/config'
import AttachmentImageViewer from './AttachmentImageViewer'
import { thumbnailProps, useImageUploads } from './ImageUploadProgress'

export interface ComposerImage {
  id: string
  src: string
  name: string
}

/** A composer's previews. Omit onRemove while sending to keep the viewer available. */
export function ComposerImages({
  images,
  label,
  removeLabel,
  uploadingLabel,
  onRemove,
  disabled,
  testId,
}: {
  images: readonly ComposerImage[]
  label: string
  removeLabel: (name: string) => string
  uploadingLabel?: string | undefined
  onRemove?: ((id: string) => void) | undefined
  disabled?: boolean | undefined
  testId?: string | undefined
}) {
  const uploads = useImageUploads()
  const t = useChatConfig().strings.attachmentUpload
  const uploading = uploadingLabel ?? t.uploading
  // Removing an earlier image must not move the viewer to another one.
  const [viewing, setViewing] = useState<string | null>(null)
  const thumbnails = useRef(new Map<string, HTMLButtonElement>())
  const index = images.findIndex((image) => image.id === viewing)
  // A restored draft may reuse the same IDs but must not reopen the viewer.
  if (viewing !== null && index < 0) {
    setViewing(null)
  }
  if (images.length === 0) {
    return null
  }
  return (
    <div className="flex items-center gap-2">
      <ul aria-label={label} data-testid={testId} className="flex flex-wrap gap-2">
        {images.map(({ id, src, name }) => {
          const percent = uploads?.get(id)
          const remove = removeLabel(name)
          return (
            <li key={id} className="relative" aria-busy={percent !== undefined}>
              <button
                type="button"
                ref={(element) => {
                  if (element) {
                    thumbnails.current.set(id, element)
                  } else {
                    thumbnails.current.delete(id)
                  }
                }}
                onClick={() => setViewing(id)}
                {...thumbnailProps(
                  'block cursor-zoom-in rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--theme-focus)',
                  percent,
                )}
              >
                <img
                  src={src}
                  alt={name}
                  title={name}
                  className="h-14 w-14 rounded-lg border theme-border object-cover"
                />
              </button>
              {onRemove && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onRemove(id)}
                  aria-label={remove}
                  title={remove}
                  className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full border theme-border bg-(--theme-panel-bg) theme-muted-text hover:theme-text"
                >
                  <CloseIcon className="h-3 w-3" />
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {images.some(({ id }) => uploads?.has(id)) && (
        <span
          role="status"
          aria-label={uploading}
          className="text-sm theme-muted-text motion-safe:sr-only"
        >
          {uploading}
        </span>
      )}
      <AttachmentImageViewer
        images={images}
        index={index < 0 ? null : index}
        onIndexChange={(next) => setViewing(images[next]?.id ?? null)}
        onClose={() => setViewing(null)}
        returnFocusTo={(next) => {
          const id = images[next]?.id
          return id === undefined ? undefined : thumbnails.current.get(id)
        }}
      />
    </div>
  )
}
