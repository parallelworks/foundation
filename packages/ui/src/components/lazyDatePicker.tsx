import { Component, lazy, type ReactNode, useState } from 'react'

// The calendar outweighs most of what shows it, and shows only in a date filter, so it loads when
// one is about to open.
type DatePickerModule = typeof import('./DatePicker')
type Part = 'DatePicker' | 'Calendar'
let loaded: DatePickerModule | undefined
let loading: Promise<DatePickerModule> | undefined

/** Loads the date picker's module. A failed load is forgotten, so the next try fetches it again. */
function loadDatePicker() {
  loading ??= import('./DatePicker').then(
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

export function preloadDatePicker() {
  // A failure here shows when the picker draws, and drawing loads it again.
  loadDatePicker().catch(() => {})
}

// A lazy component shows its fallback on its first render even once its module has loaded, so the
// loaded one is used then. React keeps a lazy component's failure, so a retry takes a new one.
function datePickerPart<P extends Part>(part: P): DatePickerModule[P] {
  return (
    loaded?.[part] ??
    (lazy(() =>
      loadDatePicker().then((module) => ({ default: module[part] })),
    ) as unknown as DatePickerModule[P])
  )
}

/** A part of the date picker that draws inside `DatePickerBoundary` and `Suspense`; `retry` loads it again after a failed download. */
export function useDatePickerPart<P extends Part>(part: P) {
  const [Picker, setPicker] = useState(() => datePickerPart(part))
  const [attempt, setAttempt] = useState(0)
  const retry = () => {
    setPicker(() => datePickerPart(part))
    setAttempt((count) => count + 1)
  }
  return { Picker, attempt, retry }
}

/** Shows `failed` in place of a date picker whose download failed, rather than unmounting the page up to the host's nearest boundary. */
export class DatePickerBoundary extends Component<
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
