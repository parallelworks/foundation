import type { Ref } from 'react'

/** Sets a ref and returns how to unset it: a callback ref's own cleanup, or a call with null.
 *  Return it from a callback ref that passes its node on, so React 19 runs the cleanup a ref
 *  returned rather than calling it with null. */
export function assignRef<T>(ref: Ref<T> | undefined, node: T): () => void {
  if (typeof ref === 'function') {
    const cleanup = ref(node)
    return typeof cleanup === 'function' ? cleanup : () => ref(null)
  }
  if (ref) {
    ref.current = node
    return () => {
      ref.current = null
    }
  }
  return () => {}
}
