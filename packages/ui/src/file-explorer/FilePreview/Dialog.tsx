import { useEffect, useId, useRef, useState } from 'react'
import { type ErrorMessage, ShownError } from '../errorText'
import type { PreviewLimits, TreeNode, TStorage } from '../lib/types'
import { FilePreview } from '.'
import { clearPreviewCache, dialogPreviewRoot } from './previewCache'
import type { PreviewTarget } from './Viewer'

export interface FilePreviewDialogProps extends PreviewTarget {
  name: string
  /** Tells the file from another of its name; a new path shows another file. */
  path: string
  contentType?: string | undefined
  /** Finds the file each time the dialog opens: where its bytes are, and how many when that is
   *  known. What it throws shows in place of the preview, and the file can't be downloaded. */
  locate: () => Promise<{ url: string; size?: number | undefined }>
  /** Words what `locate` threw, such as an API error by its code. */
  errorMessage?: ErrorMessage | undefined
  /** Above these the dialog offers a download instead. */
  limits?: Partial<PreviewLimits> | undefined
  /** The largest file the host transfers. */
  transferLimitBytes?: number | undefined
  onDownload: () => void
  onClose: () => void
}

/** The file explorer's preview for one file a host names, such as one a message links to. It is
 *  open while it is mounted, and reads the file again the next time. */
export function FilePreviewDialog({
  name,
  path,
  contentType,
  locate,
  errorMessage,
  limits,
  transferLimitBytes,
  onDownload,
  onClose,
  ...target
}: FilePreviewDialogProps) {
  const key = `${dialogPreviewRoot(useId())}${path}`
  const keyRef = useRef(key)
  keyRef.current = key
  const [found, setFound] = useState<{ key: string; size: number | undefined }>()
  const size = found?.key === key ? found.size : undefined
  const locateRef = useRef(locate)
  locateRef.current = locate

  useEffect(() => () => clearPreviewCache((cached) => cached.startsWith(key)), [key])

  const node: TreeNode = { name, path: key, type: 'file', size, contentType }
  const storage: TStorage = {
    id: key,
    name,
    user: '',
    previewLimits: limits,
    transferLimitBytes,
  }
  const find = async (): Promise<[string, null]> => {
    try {
      const file = await locateRef.current()
      // One found after the dialog moved on to another file says nothing about that file.
      if (keyRef.current === key) {
        setFound({ key, size: file.size })
      }
      return [file.url, null]
    } catch (error) {
      // The host's words come first: the explorer's own describe a storage service's refusal.
      const words = errorMessage?.(error)
      throw words ? new ShownError(words) : error
    }
  }
  return (
    <FilePreview
      open
      node={node}
      storage={storage}
      signed={false}
      getPresignedUrl={find}
      onClose={onClose}
      onDownload={found?.key === key ? () => onDownload() : undefined}
      {...target}
    />
  )
}
