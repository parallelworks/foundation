import { Component, type ComponentType, lazy, type ReactNode, useState } from 'react'

/** A module that loads when it is first needed. A failed load is forgotten, so the next try
 *  fetches it again. */
export function onDemand<M>(load: () => Promise<M>) {
  let loaded: M | undefined
  let loading: Promise<M> | undefined
  const get = () => {
    loading ??= load().then(
      (module) => {
        loaded = module
        return module
      },
      (error: unknown) => {
        loading = undefined
        throw error
      },
    )
    return loading
  }
  // A lazy component shows its fallback on its first render even once its module has loaded, so the
  // loaded one is used then. React keeps a lazy component's failure, so a retry takes a new one.
  const part = <K extends keyof M>(key: K): M[K] =>
    loaded?.[key] ??
    (lazy(() =>
      get().then((module) => ({ default: module[key] as ComponentType<object> })),
    ) as unknown as M[K])
  return {
    /** Starts the download. A failure here shows when a part draws, and drawing loads it again. */
    preload() {
      get().catch(() => {})
    },
    /** A component of the module, drawn inside `LoadBoundary` and `Suspense`; `retry` loads it
     *  again after a failed download. */
    usePart<K extends keyof M>(key: K) {
      const [Part, setPart] = useState(() => part(key))
      const [attempt, setAttempt] = useState(0)
      const retry = () => {
        setPart(() => part(key))
        setAttempt((count) => count + 1)
      }
      return { Part, attempt, retry }
    },
  }
}

/** Shows `failed` in place of a part whose download failed, rather than unmounting the page up to
 *  the host's nearest boundary. Keyed on the attempt, so a retry draws the part again. */
export class LoadBoundary extends Component<
  { failed: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  override render() {
    return this.state.failed ? this.props.failed : this.props.children
  }
}
