type Part = 'year' | 'month' | 'day'

// The order a locale writes a numeric date in, such as month, day, year; built once per locale.
const orders = new Map<string | undefined, Part[]>()
function partOrder(locale: string | undefined): Part[] {
  let order = orders.get(locale)
  if (!order) {
    order = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'numeric', day: 'numeric' })
      .formatToParts(new Date(2001, 10, 22))
      .map((part) => part.type)
      .filter((type): type is Part => type === 'year' || type === 'month' || type === 'day')
    orders.set(locale, order)
  }
  return order
}

function calendarDay(year: number, month: number, day: number): Date | undefined {
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? date
    : undefined
}

/** The local day typed text names: `yyyy-mm-dd`, or the locale's numeric date in its own
 *  order, such as `10/30/2026` or `30.10.26`; a day and month alone fall in this year. */
export function parseTypedDate(
  text: string,
  locale: string | undefined,
  today = new Date(),
): Date | undefined {
  const trimmed = text.trim()
  const iso = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (iso) {
    return calendarDay(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  }
  const numbers = trimmed.split(/\D+/).filter(Boolean).map(Number)
  if (numbers.length < 2 || numbers.length > 3) {
    return undefined
  }
  const order = partOrder(locale)
  const parts = numbers.length === 3 ? order : order.filter((part) => part !== 'year')
  const value = { year: today.getFullYear(), month: 0, day: 0 }
  parts.forEach((part, index) => {
    value[part] = numbers[index] ?? 0
  })
  if (numbers.length === 3 && value.year < 100) {
    value.year += 2000
  }
  return calendarDay(value.year, value.month, value.day)
}

/** A day as the locale writes it in numbers, the form `parseTypedDate` reads back. */
export function formatNumericDate(date: Date, locale: string | undefined): string {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    // Digits the box can read back, whatever the locale writes numbers in.
    numberingSystem: 'latn',
  }).format(date)
}

// The locale's words for before and after noon, lowercased without dots or spaces; built once
// per locale.
const periods = new Map<string | undefined, { am: string[]; pm: string[] }>()
const bare = (word: string) => word.toLowerCase().replace(/[.\s]/g, '')
function dayPeriods(locale: string | undefined) {
  let words = periods.get(locale)
  if (!words) {
    const format = new Intl.DateTimeFormat(locale, { hour: 'numeric', hour12: true })
    const word = (hour: number) =>
      bare(
        format.formatToParts(new Date(2001, 10, 22, hour)).find((part) => part.type === 'dayPeriod')
          ?.value ?? '',
      )
    // English's too, which a keyboard anywhere types.
    words = {
      am: ['a', 'am', word(1)].filter(Boolean),
      pm: ['p', 'pm', word(13)].filter(Boolean),
    }
    periods.set(locale, words)
  }
  return words
}

/** The minutes after midnight typed text names: `14:30`, `1430`, `2:30 pm`, `9` or `9a`, with
 *  the locale's own words for before and after noon, on either side as it writes them, as well
 *  as English's. */
export function parseTypedTime(text: string, locale: string | undefined): number | undefined {
  const match = text.trim().match(/^(\D*?)\s*(\d{1,2})(?:[:h]?(\d{2}))?\s*(\D*)$/)
  if (!match) {
    return undefined
  }
  const before = bare(match[1] ?? '')
  const after = bare(match[4] ?? '')
  let hour = Number(match[2])
  const minute = Number(match[3] ?? 0)
  if (minute > 59 || (before && after)) {
    return undefined
  }
  const period = before || after
  if (period) {
    const { am, pm } = dayPeriods(locale)
    const afternoon = pm.includes(period)
    if ((!afternoon && !am.includes(period)) || hour < 1 || hour > 12) {
      return undefined
    }
    hour = (hour % 12) + (afternoon ? 12 : 0)
  } else if (hour > 23) {
    return undefined
  }
  return hour * 60 + minute
}

/** A time as the locale writes it, from minutes after midnight; `typed` writes it in the
 *  digits `parseTypedTime` reads back. */
export function formatTime(minutes: number, locale: string | undefined, typed = false): string {
  return new Intl.DateTimeFormat(locale, {
    hour: 'numeric',
    minute: '2-digit',
    ...(typed && { numberingSystem: 'latn' }),
  }).format(new Date(2001, 10, 22, Math.floor(minutes / 60), minutes % 60))
}
