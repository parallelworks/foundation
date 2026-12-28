const MARK = /[.,]/
const ANY_SPACE = /(?<=\d)\p{Zs}+(?=\d)/gu
// A French or SI amount, 1 234,56, whose comma is its decimal mark in any locale.
const SPACED_AMOUNT = /(\d\p{Zs}+\d+)[.,](?=\d+(?![\d.,]))/u
// The digits and marks of each number in the text; a mark that ends a word, as in `kr.`, is not one.
const NUMBERS = /(?:(?<!\p{L})[.,]+)?\d(?:[\d.,]*\d)?/gu

interface Marks {
  group: string | undefined
  decimal: string
  /** The digits in each group above the last three: two in India, three elsewhere. */
  groupSize: number
}

const known = new Map<string, Marks>()

function marksOf(locale: Intl.LocalesArgument, format: Intl.NumberFormatOptions): Marks {
  const { style, currency } = format
  const options: Intl.NumberFormatOptions =
    style === 'currency' && currency ? { style, currency } : {}
  const key = JSON.stringify([locale?.toString(), options.currency])
  let marks = known.get(key)
  if (!marks) {
    const parts = new Intl.NumberFormat(locale, {
      ...options,
      minimumFractionDigits: 1,
      useGrouping: true,
    }).formatToParts(1234567890.5)
    marks = {
      group: parts.find((part) => part.type === 'group')?.value,
      decimal: parts.find((part) => part.type === 'decimal')?.value ?? '.',
      groupSize: parts.filter((part) => part.type === 'integer').at(-2)?.value.length ?? 3,
    }
    known.set(key, marks)
  }
  return marks
}

function isGrouped(number: string, group: string, decimal: string, groupSize = 3): boolean {
  const integer = (size: number) =>
    `[1-9]\\d{0,${size - 1}}(?:[${group}]\\d{${size}})*[${group}]\\d{3}`
  return new RegExp(`^(?:${integer(3)}|${integer(groupSize)})(?:[${decimal}]\\d+)?$`).test(number)
}

/** Whether every comma and point in `text` can be what the locale has it stand for. The number
 *  field drops the ones it takes for thousands separators, wherever they are, so in English it
 *  reads `12,5` as 125. */
export function marksFit(
  text: string,
  locale: Intl.LocalesArgument,
  format: Intl.NumberFormatOptions,
): boolean {
  const { group, decimal, groupSize } = marksOf(locale, format)
  if (!MARK.test(decimal)) {
    return true
  }
  const other = decimal === '.' ? ',' : '.'
  const showsGroups = !!format.useGrouping && format.useGrouping !== 'false'
  // Where the decimal mark is a comma, the field also reads a point as one, unless the points
  // it shows are thousands separators.
  const readsPoint = decimal === ',' && !(group === '.' && showsGroups)
  const numbers = text
    .normalize('NFKC')
    .replace(SPACED_AMOUNT, `$1${decimal}`)
    .replace(ANY_SPACE, '')
    .match(NUMBERS)
  return (numbers ?? []).every(
    (number) =>
      new RegExp(`^\\d*(?:[${decimal}]\\d+)?$`).test(number) ||
      (group === other && isGrouped(number, other, decimal, groupSize)) ||
      (readsPoint &&
        (/^\d*\.\d+$/.test(number) ||
          (number.includes(',') &&
            (isGrouped(number, '.', ',') ||
              (number.includes('.') && isGrouped(number, ',', '.')))))),
  )
}

/** Whether going from `before` to `after` put in a comma or a point other than the locale's
 *  decimal mark, or left more than one of those. Deleting a digit of a number shown as 1,234 leaves 1,23, whose comma nobody
 *  typed. */
export function entersGroupMark(
  before: string,
  after: string,
  locale: Intl.LocalesArgument,
  format: Intl.NumberFormatOptions,
): boolean {
  let start = 0
  while (start < after.length && before[start] === after[start]) {
    start++
  }
  let end = 0
  while (
    end < Math.min(before.length, after.length) - start &&
    before.at(-1 - end) === after.at(-1 - end)
  ) {
    end++
  }
  const entered = after.slice(start, after.length - end).normalize('NFKC')
  const { decimal } = marksOf(locale, format)
  const isDecimal = (mark: string) => mark === decimal
  return (
    (entered.match(/[.,]/g) ?? []).some((mark) => !isDecimal(mark)) ||
    [...after].filter(isDecimal).length > 1
  )
}
