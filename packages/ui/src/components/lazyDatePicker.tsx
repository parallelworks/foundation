import { LoadBoundary, onDemand } from './onDemand'

// The calendar outweighs most of what shows it, and shows only in a date filter, so it loads when
// one is about to open.
const datePicker = onDemand(() => import('./DatePicker'))

export const preloadDatePicker = datePicker.preload

/** A part of the date picker that draws inside `DatePickerBoundary` and `Suspense`; `retry` loads it again after a failed download. */
export function useDatePickerPart<P extends 'DatePicker' | 'Calendar'>(part: P) {
  const { Part, attempt, retry } = datePicker.usePart(part)
  return { Picker: Part, attempt, retry }
}

/** Shows `failed` in place of a date picker whose download failed, rather than unmounting the page up to the host's nearest boundary. */
export const DatePickerBoundary = LoadBoundary
