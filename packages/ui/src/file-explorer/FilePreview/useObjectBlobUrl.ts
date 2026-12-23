import { useCallback } from 'react'
import { useObjectBytes } from './useObjectBytes'

const revoke = (blobUrl: string) => URL.revokeObjectURL(blobUrl)

/** Fetch an object into a blob URL with a forced MIME type so e.g. PDFs render inline even when served as octet-stream; cached per `cacheKey` so repeated mounts share one download and one blob URL, revoked when the cache drops it. */
export function useObjectBlobUrl(
  url: string,
  {
    mimeType,
    ...options
  }: {
    maxBytes: number
    knownSize?: number | undefined
    mimeType: string
    cacheKey: string
  },
) {
  const toContent = useCallback(
    (bytes: Uint8Array<ArrayBuffer>) => URL.createObjectURL(new Blob([bytes], { type: mimeType })),
    [mimeType],
  )
  const { content: blobUrl, ...state } = useObjectBytes(url, {
    ...options,
    toContent,
    dispose: revoke,
  })
  return { blobUrl, ...state }
}
