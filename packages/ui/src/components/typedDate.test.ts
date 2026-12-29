import { formatNumericDate, formatTime, parseTypedDate, parseTypedTime } from './typedDate'

const day = (date: Date | undefined) =>
  date && [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-')
const today = new Date(2026, 9, 19)

describe('parseTypedDate', () => {
  it('reads yyyy-mm-dd in any locale', () => {
    expect(day(parseTypedDate('2026-10-30', 'de-DE', today))).toBe('2026-10-30')
    expect(day(parseTypedDate(' 2026-1-5 ', 'en-US', today))).toBe('2026-1-5')
  })

  it("reads the locale's numeric date in its own order", () => {
    expect(day(parseTypedDate('10/30/2026', 'en-US', today))).toBe('2026-10-30')
    expect(day(parseTypedDate('30.10.2026', 'de-DE', today))).toBe('2026-10-30')
    expect(day(parseTypedDate('30/10/26', 'en-GB', today))).toBe('2026-10-30')
  })

  it('puts a day and month alone in this year', () => {
    expect(day(parseTypedDate('30.10', 'de-DE', today))).toBe('2026-10-30')
  })

  it('refuses days that do not exist and text that is no date', () => {
    expect(parseTypedDate('2026-02-30', 'en-US', today)).toBeUndefined()
    expect(parseTypedDate('13/01/2026', 'en-US', today)).toBeUndefined()
    expect(parseTypedDate('soon', 'en-US', today)).toBeUndefined()
    expect(parseTypedDate('1/2/3/4', 'en-US', today)).toBeUndefined()
  })

  it('reads back what formatNumericDate writes', () => {
    for (const locale of ['en-US', 'de-DE', 'ja-JP', 'ar-EG', 'fr-FR']) {
      const date = new Date(2026, 9, 30)
      expect(day(parseTypedDate(formatNumericDate(date, locale), locale, today))).toBe('2026-10-30')
    }
  })
})

describe('parseTypedTime', () => {
  it('reads a 24-hour time, with or without its colon', () => {
    expect(parseTypedTime('14:30', 'en-US')).toBe(14 * 60 + 30)
    expect(parseTypedTime(' 1430 ', 'de-DE')).toBe(14 * 60 + 30)
    expect(parseTypedTime('930', 'en-US')).toBe(9 * 60 + 30)
    expect(parseTypedTime('0:05', 'en-US')).toBe(5)
    expect(parseTypedTime('14h30', 'fr-FR')).toBe(14 * 60 + 30)
    expect(parseTypedTime('9', 'en-US')).toBe(9 * 60)
  })

  it('reads before and after noon in English anywhere, and in the locale', () => {
    expect(parseTypedTime('2:30 pm', 'de-DE')).toBe(14 * 60 + 30)
    expect(parseTypedTime('2:30PM', 'en-US')).toBe(14 * 60 + 30)
    expect(parseTypedTime('9a', 'en-US')).toBe(9 * 60)
    expect(parseTypedTime('12 a.m.', 'en-US')).toBe(0)
    expect(parseTypedTime('12:15 p', 'en-US')).toBe(12 * 60 + 15)
    expect(parseTypedTime('午後2:30', 'ja-JP')).toBe(14 * 60 + 30)
  })

  it('refuses times that do not exist and text that is no time', () => {
    expect(parseTypedTime('24:00', 'en-US')).toBeUndefined()
    expect(parseTypedTime('9:60', 'en-US')).toBeUndefined()
    expect(parseTypedTime('13 pm', 'en-US')).toBeUndefined()
    expect(parseTypedTime('0 am', 'en-US')).toBeUndefined()
    expect(parseTypedTime('9:5', 'en-US')).toBeUndefined()
    expect(parseTypedTime('noon', 'en-US')).toBeUndefined()
    expect(parseTypedTime('pm 2 pm', 'en-US')).toBeUndefined()
  })

  it('reads back what formatTime writes for typing', () => {
    for (const locale of ['en-US', 'de-DE', 'ja-JP', 'ko-KR', 'ar-EG', 'fr-FR', 'es-US', 'zh-CN']) {
      for (const minutes of [0, 9 * 60 + 30, 12 * 60 + 59, 23 * 60 + 59]) {
        expect([locale, parseTypedTime(formatTime(minutes, locale, true), locale)]).toEqual([
          locale,
          minutes,
        ])
      }
    }
  })
})
