import { act } from '@testing-library/react'
import { vi } from 'vitest'

/** Stands in for ResizeObserver, which jsdom lacks, until `vi.unstubAllGlobals()`. The function it
 *  returns tells every observer still connected that what it watches was laid out again, as the
 *  browser does after a frame's layout. */
export function observeResizes(): () => void {
  const observers = new Set<ResizeObserverCallback>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
        observers.add(callback)
      }
      observe() {}
      unobserve() {}
      disconnect() {
        observers.delete(this.callback)
      }
    },
  )
  return () =>
    act(() => {
      for (const callback of observers) {
        callback([], {} as ResizeObserver)
      }
    })
}
