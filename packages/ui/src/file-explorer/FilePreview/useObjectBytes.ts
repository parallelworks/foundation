import { useEffect, useState } from 'react'
import { CorsError } from '../lib/errors'
import { fetchPreviewObject, loadPreviewContent, peekPreviewContent } from './previewCache'
import { readCappedBytes } from './readCappedBytes'

interface BytesResult<T> {
  content: T | null
  tooLarge: boolean
}

interface ObjectBytesState<T> extends BytesResult<T> {
  loading: boolean
  error: string | null
  corsError: boolean
}

const IDLE = {
  content: null,
  loading: false,
  error: null,
  tooLarge: false,
  corsError: false,
}

/** Fetch a whole object and keep what `toContent` makes of its bytes, cached per `cacheKey` so repeated mounts share one download; `dispose` frees the content when the cache drops it. Both functions must stay the same between renders. */
export function useObjectBytes<T>(
  url: string,
  {
    maxBytes,
    knownSize,
    cacheKey,
    toContent,
    dispose,
  }: {
    maxBytes: number
    knownSize?: number | undefined
    cacheKey: string
    toContent: (bytes: Uint8Array<ArrayBuffer>) => T
    dispose?: ((content: T) => void) | undefined
  },
): ObjectBytesState<T> {
  const [state, setState] = useState<ObjectBytesState<T>>({ ...IDLE, loading: true })

  const tooLarge = typeof knownSize === 'number' && knownSize > maxBytes

  useEffect(() => {
    if (tooLarge) {
      setState({ ...IDLE, tooLarge: true })
      return
    }

    let canceled = false
    const record = loadPreviewContent<BytesResult<T>>(
      cacheKey,
      async (signal) => {
        const response = await fetchPreviewObject(cacheKey, url, signal)
        const { bytes, tooLarge: exceeded } = await readCappedBytes(response, maxBytes)
        return exceeded
          ? { content: null, tooLarge: true }
          : { content: toContent(bytes), tooLarge: false }
      },
      ({ content }) => {
        if (content !== null) {
          dispose?.(content)
        }
      },
    )
    setState(record.value ? { ...IDLE, ...record.value } : { ...IDLE, loading: true })
    record.promise
      .then((result) => {
        if (!canceled) {
          setState({ ...IDLE, ...result })
        }
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return
        }
        if (!canceled) {
          setState({
            ...IDLE,
            error: err instanceof Error ? err.message : 'Failed to load file',
            corsError: err instanceof CorsError,
          })
        }
      })

    return () => {
      canceled = true
    }
  }, [url, cacheKey, maxBytes, tooLarge, toContent, dispose])

  if (tooLarge) {
    return { ...IDLE, tooLarge: true }
  }
  const cached = peekPreviewContent<BytesResult<T>>(cacheKey)
  return cached ? { ...IDLE, ...cached } : state
}
