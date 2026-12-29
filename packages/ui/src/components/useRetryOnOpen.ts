import { useState } from 'react'

/** For a part that loads as something opens: a download that failed is tried again when it opens
 *  again, rather than showing the old failure, such as one that failed while it was closed. Pass
 *  `onError` to its `LoadBoundary`, and `retry` to its failure's Retry. */
export function useRetryOnOpen(open: boolean, retry: () => void) {
  const [failed, setFailed] = useState(false)
  const [wasOpen, setWasOpen] = useState(open)
  const again = () => {
    setFailed(false)
    retry()
  }
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open && failed) {
      again()
    }
  }
  return { onError: () => setFailed(true), retry: again }
}
