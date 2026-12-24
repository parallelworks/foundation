import { prefersReducedMotion } from '../../reducedMotion'

/** How long the spring seems to take: it lands without overshoot in about this long. */
const SPRING_MS = 400

const REST_PX = 0.5
const REST_PX_PER_MS = 0.02

export interface Glide {
  /** Draws the rows `px` below where they now stand and springs them there. Added to a glide
   *  under way, which keeps its speed, so rows that move again mid-way never jerk. With `most`,
   *  it draws them no further from their place than that, or than they already are: rows that
   *  keep moving faster than they are eased would otherwise fall ever further behind. */
  by: (px: number, most?: number) => void
  /** How far below their place the rows are drawn now, to take off a measured position. */
  offset: () => number
  /** Says the rows' place has moved to within `px` of where they are drawn, which leaves them
   *  that much still to go, at the speed they had. */
  leave: (px: number) => void
  /** Puts the rows in their place at once. */
  stop: () => void
}

/** One step of a critically damped spring toward 0, exact however long the frame took. */
export function springStep(
  offset: number,
  velocity: number,
  ms: number,
): { offset: number; velocity: number } {
  const omega = (2 * Math.PI) / SPRING_MS
  const pull = velocity + omega * offset
  const decay = Math.exp(-omega * ms)
  return {
    offset: (offset + pull * ms) * decay,
    velocity: (velocity - omega * pull * ms) * decay,
  }
}

/** Eases a list's rows to where a scroll has already put them. The list scrolls at once, as
 *  following its end relies on, and only a transform moves, so no frame lays the rows out again. */
export function createGlide(rows: () => HTMLElement | null, onRest: () => void): Glide {
  let offset = 0
  let velocity = 0
  let last = 0
  let frame = 0

  const draw = () => {
    const el = rows()
    if (!el) {
      return
    }
    const moving = offset !== 0
    el.style.transform = moving ? `translateY(${offset}px)` : ''
    // Rows drawn below their place would lengthen the list, and its end would no longer be its end.
    if (el.parentElement) {
      el.parentElement.style.overflowY = moving ? 'clip' : ''
    }
  }

  const stop = () => {
    cancelAnimationFrame(frame)
    frame = 0
    velocity = 0
    if (offset !== 0) {
      offset = 0
      draw()
    }
  }

  const step = (now: number) => {
    const next = springStep(offset, velocity, Math.max(0, now - last))
    last = now
    if (Math.abs(next.offset) < REST_PX && Math.abs(next.velocity) < REST_PX_PER_MS) {
      stop()
      onRest()
      return
    }
    offset = next.offset
    velocity = next.velocity
    draw()
    frame = requestAnimationFrame(step)
  }

  return {
    by(px, most = Number.POSITIVE_INFINITY) {
      if (Math.abs(px) < 1 || prefersReducedMotion()) {
        return
      }
      // A hidden page runs no frames, so nothing would bring the rows back.
      if (document.hidden) {
        stop()
        return
      }
      const reach = Math.max(most, Math.abs(offset))
      offset = Math.min(reach, Math.max(-reach, offset + px))
      draw()
      if (!frame) {
        last = performance.now()
        frame = requestAnimationFrame(step)
      }
    },
    offset: () => offset,
    leave(px) {
      if (Math.abs(px) < 1) {
        stop()
        return
      }
      offset = px
      draw()
    },
    stop,
  }
}
