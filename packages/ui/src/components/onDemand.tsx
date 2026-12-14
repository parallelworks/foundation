import {
  Component,
  type ComponentType,
  lazy,
  type ReactNode,
  useState,
  useSyncExternalStore,
} from 'react'

/** A part's download failed, as against an error drawing it once it had arrived. */
class LoadFailure extends Error {
  constructor(cause: unknown) {
    super('A part of the page failed to download', { cause })
  }
}

/** A module that loads when it is first needed. A failed load is forgotten, so the next try
 *  fetches it again. */
export function onDemand<M>(load: () => Promise<M>) {
  let loaded: M | undefined
  let loading: Promise<M> | undefined
  const listeners = new Set<() => void>()
  const get = () => {
    loading ??= load().then(
      (module) => {
        loaded = module
        for (const listener of listeners) {
          listener()
        }
        return module
      },
      (error: unknown) => {
        loading = undefined
        throw error
      },
    )
    return loading
  }
  const current = () => loaded
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  // A lazy component shows its fallback on its first render even once its module has loaded, so the
  // loaded one is used then. React keeps a lazy component's failure, so a retry takes a new one.
  const part = <K extends keyof M>(key: K): M[K] =>
    loaded?.[key] ??
    (lazy(() =>
      get().then(
        (module) => ({ default: module[key] as ComponentType<object> }),
        (error: unknown) => {
          throw new LoadFailure(error)
        },
      ),
    ) as unknown as M[K])
  return {
    /** Starts the download. A failure here shows when a part draws, and drawing loads it again. */
    preload() {
      get().catch(() => {})
    },
    /** The download, for a caller that must know when the module arrives or fails without
     *  drawing a part, such as to swap a button only while nobody is on it. */
    load: get,
    /** The module, once it has loaded. */
    loaded: current,
    /** A component of the module, drawn inside `LoadBoundary` and `Suspense`; `retry` loads it
     *  again after a failed download. Once the module arrives, by this part's download, another's
     *  Retry or a preload, the part is the loaded one, and `attempt` changes, so a boundary keyed on
     *  it that showed a failed download draws it. */
    usePart<K extends keyof M>(key: K) {
      const arrived = useSyncExternalStore(subscribe, current, current)
      const [Part, setPart] = useState(() => part(key))
      const [attempt, setAttempt] = useState(0)
      const retry = () => {
        setPart(() => part(key))
        setAttempt((count) => count + 1)
      }
      return arrived
        ? { Part: arrived[key], attempt: attempt * 2 + 1, retry }
        : { Part, attempt: attempt * 2, retry }
    },
    /** Calls `listener` once the module has loaded, as `useSyncExternalStore` subscribes. */
    subscribe,
  }
}

/** Shows `failed` in place of a part whose download failed, rather than unmounting the page up to
 *  the host's nearest boundary. Keyed on the attempt, so a retry draws the part again. An error
 *  drawing a part that did arrive is the host's, as it would be without the boundary. */
export class LoadBoundary extends Component<
  {
    failed: ReactNode
    children: ReactNode
    /** Told of a failed download, such as to try again when what it is in opens again. */
    onError?: ((error: unknown) => void) | undefined
  },
  { error: unknown }
> {
  override state = { error: undefined as unknown }

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('A part of the page failed to draw') }
  }

  override componentDidCatch(error: unknown) {
    // Only a download's failure shows `failed`; any other error is the host's.
    if (error instanceof LoadFailure) {
      this.props.onError?.(error)
    }
  }

  override render() {
    const { error } = this.state
    if (error === undefined) {
      return this.props.children
    }
    if (error instanceof LoadFailure) {
      return this.props.failed
    }
    throw error
  }
}
