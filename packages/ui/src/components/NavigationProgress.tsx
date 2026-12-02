import { useEffect, useState } from 'react'
import { cx } from '../cx'
import { useReducedMotion } from '../reducedMotion'

export interface NavigationProgressProps {
  /** Whether the next page is on its way, such as while a router loads a route's data. */
  active: boolean
  /** How long a load runs before the bar shows, in milliseconds. A load that ends sooner shows
   *  nothing, so a page already at hand doesn't flash it. 150 by default. */
  delay?: number | undefined
  /** `window` pins the bar along the top of the window; `container` along the top of the
   *  nearest positioned box, such as a content panel. */
  placement?: 'window' | 'container' | undefined
  className?: string | undefined
}

// idle: nothing shown. start: drawn short for a frame, so its width grows from there. run:
// growing toward the end, slower as it nears it. finish: running to the end once the load is
// done. fade: fading out from the end.
type Phase = 'idle' | 'start' | 'run' | 'finish' | 'fade'

const FINISH_MS = 200

// Full literal strings, so Tailwind's scanner emits them. The run's curve gets most of the way
// at once and then barely moves, so a slow load still looks under way without reaching the end.
const fillClasses: Record<Exclude<Phase, 'idle'>, string> = {
  start: 'w-[8%]',
  run: 'w-[90%] transition-[width] duration-8000 ease-[cubic-bezier(0.1,0.7,0.2,1)]',
  finish: 'w-full transition-[width] duration-200 ease-out',
  fade: 'w-full opacity-0 transition-opacity duration-200 ease-out',
}

/** A thin bar along the top while the next page loads, after a moment's delay. It says how
 *  long has passed rather than how much is left, so it is for the eye only: the host's page
 *  title and route announcement tell assistive technology when the page arrives. Under reduced
 *  motion it stands still and leaves at once. */
export function NavigationProgress({
  active,
  delay = 150,
  placement = 'window',
  className,
}: NavigationProgressProps) {
  const reduced = useReducedMotion()
  const [phase, setPhase] = useState<Phase>('idle')
  useEffect(() => {
    switch (phase) {
      case 'idle': {
        if (!active) {
          return
        }
        const timer = setTimeout(() => setPhase('start'), delay)
        return () => clearTimeout(timer)
      }
      case 'start': {
        if (!active) {
          setPhase(reduced ? 'idle' : 'finish')
          return
        }
        // Two frames: the first lays out the short bar, the second starts it growing from there.
        let inner = 0
        const outer = requestAnimationFrame(() => {
          inner = requestAnimationFrame(() => setPhase('run'))
        })
        return () => {
          cancelAnimationFrame(outer)
          cancelAnimationFrame(inner)
        }
      }
      case 'run':
        if (!active) {
          setPhase(reduced ? 'idle' : 'finish')
        }
        return
      default: {
        // Another load began while this one was leaving: start over from the beginning.
        if (active) {
          setPhase('start')
          return
        }
        const timer = setTimeout(() => setPhase(phase === 'finish' ? 'fade' : 'idle'), FINISH_MS)
        return () => clearTimeout(timer)
      }
    }
  }, [phase, active, delay, reduced])
  if (phase === 'idle') {
    return null
  }
  return (
    <div
      aria-hidden="true"
      data-navigation-progress={phase}
      // A step above the page header's layer: a header that sticks to the top at that layer and
      // comes later in the page would otherwise draw over the bar.
      className={cx(
        'pointer-events-none inset-x-0 top-0 z-[calc(var(--layer-header)+1)] h-0.75',
        placement === 'window' ? 'fixed' : 'absolute',
        className,
      )}
    >
      <div
        className={cx(
          'h-full rounded-e-full bg-(--theme-accent) motion-reduce:transition-none',
          fillClasses[phase],
        )}
      />
    </div>
  )
}
