import { Popover } from '@base-ui/react/popover'
import { type ClassNames, type DateRange, DayPicker, type Matcher } from '@daypicker/react'
import { type ReactElement, type ReactNode, useCallback, useId, useRef, useState } from 'react'
import { cx } from '../cx'
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon, ClockIcon } from '../icons'
import { buttonClasses } from './buttonClasses'
import { useFieldLabelledControl } from './Field'
import { type FieldBoxSize, fieldBox } from './fieldBox'
import { panelClassName, panelListClassName, positionerClassName } from './floating'
import { ListboxOption, useListboxNavigation } from './Listbox'
import { useLocale, useStrings } from './Provider'
import { PopupPortal } from './popupContainer'
import { Tooltip } from './Tooltip'
import { formatNumericDate, formatTime, parseTypedDate, parseTypedTime } from './typedDate'

export interface DatePickerProps {
  /** As a native date input holds it: `yyyy-MM-dd`, or with `withTime` the local
   *  `yyyy-MM-ddTHH:mm` of `datetime-local`. Empty while nothing is chosen. */
  value: string
  onValueChange: (value: string) => void
  /** A time beside the date. */
  withTime?: boolean | undefined
  /** The earliest and latest days, and with `withTime` times, that can be chosen, in the value's
   *  format. */
  min?: string | undefined
  max?: string | undefined
  /** Seconds the time steps by, such as 900 for quarter hours. */
  timeStep?: number | undefined
  /** Leaves out the clear button, for a field that always holds a date. */
  required?: boolean | undefined
  disabled?: boolean | undefined
  placeholder?: string | undefined
  id?: string | undefined
  'aria-label'?: string | undefined
  'aria-labelledby'?: string | undefined
  'aria-describedby'?: string | undefined
  'aria-invalid'?: boolean | undefined
  /** Has the button's description say the date is required, as a required Field does. */
  'aria-required'?: boolean | undefined
  /** `sm` for dense places such as toolbars and table cells, `lg` for a form that stands alone,
   *  such as sign-in. */
  size?: FieldBoxSize | undefined
  /** On the row that holds the date and the time: its width or margin. */
  className?: string | undefined
  /** Renders the field as this button, such as a chip that says the date its own way. The
   *  button shows the date itself; `placeholder` and `size` then go unused. */
  trigger?: ReactElement | undefined
  /** A hint on the trigger button. */
  triggerTooltip?: ReactNode
  /** The edge of the field the calendar lines up with. */
  align?: 'start' | 'end' | undefined
}

function CalendarChevron({ orientation }: { orientation?: string | undefined }) {
  return orientation === 'left' ? (
    <ChevronLeftIcon aria-hidden="true" />
  ) : (
    <ChevronRightIcon aria-hidden="true" />
  )
}

const calendarComponents = { Chevron: CalendarChevron }

const pad = (n: number) => String(n).padStart(2, '0')
const toDay = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

/** Today, or the end of the range today is past, so an empty calendar never opens on a month
 *  where no day can be chosen. */
const nearestInRange = (min: Date | undefined, max: Date | undefined) => {
  const now = new Date()
  return min && now < min ? min : max && now > max ? max : now
}

/** The local calendar day a value names, or undefined for none or nonsense. */
function parseDay(value: string | undefined): Date | undefined {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!match) {
    return undefined
  }
  const [, y, m, d] = match.map(Number) as [number, number, number, number]
  const date = new Date(y, m - 1, d)
  return Number.isNaN(date.getTime()) ? undefined : date
}

const timeOf = (value: string | undefined) => value?.match(/T(\d{2}:\d{2}(?::\d{2})?)/)?.[1]

/** The minutes after midnight of an `HH:mm` time, or undefined for none. */
const minutesOf = (time: string | undefined) => {
  const match = time?.match(/^(\d{2}):(\d{2})/)
  return match ? Number(match[1]) * 60 + Number(match[2]) : undefined
}

/** An `HH:mm` time from minutes after midnight, as datetime-local holds it. */
const toTime = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`

/** The locale's first day of the week, where the browser reports it; Sunday otherwise. */
function firstWeekday(tag: string | undefined): 0 | 1 | 2 | 3 | 4 | 5 | 6 {
  try {
    const locale = new Intl.Locale(tag ?? navigator.language) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number }
      weekInfo?: { firstDay: number }
    }
    const firstDay = (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay
    return firstDay === undefined ? 0 : ((firstDay % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6)
  } catch {
    return 0
  }
}

function dateFormats(locale: string | undefined) {
  return {
    caption: new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }),
    weekday: new Intl.DateTimeFormat(locale, { weekday: 'narrow' }),
    longDay: new Intl.DateTimeFormat(locale, { dateStyle: 'full' }),
    shownDay: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }),
    // A day this year goes without its year, as dates read elsewhere in a page.
    shownDayThisYear: new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }),
    longWeekday: new Intl.DateTimeFormat(locale, { weekday: 'long' }),
    weekStartsOn: firstWeekday(locale),
  }
}

// Built once per locale, since every picker on a page shares one; the browser's without a locale.
const formatsByLocale = new Map<string | undefined, ReturnType<typeof dateFormats>>()
function formatsFor(locale: string | undefined) {
  let formats = formatsByLocale.get(locale)
  if (!formats) {
    formats = dateFormats(locale)
    formatsByLocale.set(locale, formats)
  }
  return formats
}

const calendarClassNames: Partial<ClassNames> = {
  root: 'relative p-3',
  months: 'flex flex-col',
  month: 'flex flex-col gap-2',
  month_caption: 'flex h-7 items-center px-1',
  caption_label: 'text-sm font-semibold',
  nav: 'absolute top-3 right-3 flex items-center gap-1',
  button_previous: buttonClasses({ variant: 'ghost', size: 'sm', iconOnly: true }),
  button_next: buttonClasses({ variant: 'ghost', size: 'sm', iconOnly: true }),
  month_grid: 'border-collapse',
  weekdays: '',
  weekday: 'size-9 text-center text-xs font-normal text-(--theme-muted-text-color)',
  week: '',
  day: 'size-9 p-0 text-center text-sm',
  day_button:
    'size-9 rounded-md cursor-pointer hover:bg-(--theme-hover) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--theme-focus) disabled:cursor-not-allowed disabled:hover:bg-transparent',
  selected:
    '[&>button]:bg-(--theme-accent) [&>button]:text-(--theme-accent-text) [&>button]:hover:bg-(--theme-accent)',
  today: 'font-semibold [&>button]:underline [&>button]:underline-offset-4',
  outside: 'text-(--theme-muted-text-color) opacity-60',
  disabled: 'text-(--theme-muted-text-color) opacity-40',
}

const triggerClassName = (size: FieldBoxSize) =>
  cx(
    fieldBox({ size }),
    // Fills its field as every other control does; the time beside it keeps to its content.
    'flex flex-1 cursor-pointer items-center text-left',
    size === 'sm' ? 'min-w-32 gap-1.5' : 'min-w-40 gap-2',
  )

/**
 * A day from a calendar, and with `withTime` a time beside it. The value is a string as a native
 * date or datetime-local input holds it, so it reads the same in forms and URLs; months, weekdays
 * and the shown date follow the reader's locale.
 */
export function DatePicker({
  value,
  onValueChange,
  withTime = false,
  min,
  max,
  timeStep = 60,
  required = false,
  disabled = false,
  placeholder,
  id,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  'aria-required': ariaRequired,
  size = 'md',
  className,
  trigger,
  triggerTooltip,
  align = 'start',
}: DatePickerProps) {
  const t = useStrings().datePicker
  const { common } = useStrings()
  // The trigger is a button Base UI doesn't name from a Field's label, so it reads the Field.
  const field = useFieldLabelledControl()
  const [open, setOpen] = useState(false)
  const locale = useLocale()
  const { caption, weekday, longDay, shownDay, shownDayThisYear, longWeekday, weekStartsOn } =
    formatsFor(locale)
  const day = parseDay(value)
  const uid = useId()
  // The month on show, and what is typed in the box above it.
  const [month, setMonth] = useState<Date | undefined>(undefined)
  const [typed, setTyped] = useState('')
  const typedBox = useRef<HTMLInputElement>(null)
  const time = timeOf(value) ?? timeOf(min) ?? '00:00'
  const earliest = parseDay(min)
  const latest = parseDay(max)
  const outOfRange: Matcher[] = [
    ...(earliest ? [{ before: earliest }] : []),
    ...(latest ? [{ after: latest }] : []),
  ]

  const emit = (next: Date | undefined, nextTime = time) => {
    if (!next) {
      onValueChange('')
      return
    }
    onValueChange(withTime ? `${toDay(next)}T${nextTime}` : toDay(next))
  }

  const opensOn = day ?? nearestInRange(earliest, latest)
  const pick = (next: Date | undefined) => {
    emit(next)
    setOpen(false)
  }
  const onOpenChange = (next: boolean) => {
    if (next) {
      setMonth(opensOn)
      setTyped(day ? formatNumericDate(day, locale) : '')
    }
    setOpen(next)
  }
  const inRange = (date: Date) => (!earliest || date >= earliest) && (!latest || date <= latest)
  const typedDay = typed.trim() ? parseTypedDate(typed, locale) : undefined
  const typedInvalid = typed.trim() !== '' && (!typedDay || !inRange(typedDay))
  const shown = day
    ? (day.getFullYear() === new Date().getFullYear() ? shownDayThisYear : shownDay).format(day)
    : undefined
  const isRequired = Boolean(ariaRequired || field?.['aria-required'])
  const triggerProps = {
    id: id ?? field?.id,
    disabled,
    'aria-label': ariaLabel,
    'aria-labelledby': ariaLabelledBy ?? (ariaLabel ? undefined : field?.['aria-labelledby']),
    'aria-describedby':
      [isRequired && `${uid}required`, ariaDescribedBy ?? field?.['aria-describedby']]
        .filter(Boolean)
        .join(' ') || undefined,
    'aria-invalid': ariaInvalid || field?.['aria-invalid'],
  }

  // A day at an end of the range bounds the time too, as datetime-local's min and max do.
  const sameDay = (bound: string | undefined) =>
    day !== undefined && parseDay(bound)?.getTime() === day.getTime()

  const picker = (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      {/* A button can't take aria-required, so its description says it. */}
      {isRequired && (
        <span id={`${uid}required`} hidden>
          {t.required}
        </span>
      )}
      <Tooltip content={triggerTooltip}>
        {trigger ? (
          <Popover.Trigger {...triggerProps} render={trigger} />
        ) : (
          <Popover.Trigger {...triggerProps} className={triggerClassName(size)}>
            <CalendarIcon
              aria-hidden="true"
              className={cx(
                'shrink-0 text-(--theme-muted-text-color)',
                size === 'sm' ? 'size-3' : 'size-3.5',
              )}
            />
            <span className={cx('truncate', !day && 'text-(--theme-placeholder)')}>
              {shown ?? placeholder ?? t.pickDate}
            </span>
          </Popover.Trigger>
        )}
      </Tooltip>
      <PopupPortal as={Popover.Portal}>
        <Popover.Positioner
          align={align}
          sideOffset={4}
          positionMethod="fixed"
          className={positionerClassName}
        >
          {/* Typing is the quickest way in; the calendar is a Tab away. */}
          <Popover.Popup initialFocus={typedBox} className={panelClassName}>
            <div className="border-b border-(--theme-border) p-2">
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                aria-label={t.typeDate}
                aria-invalid={typedInvalid || undefined}
                aria-describedby={typedInvalid ? `${uid}invalid` : undefined}
                placeholder={formatNumericDate(new Date(), locale)}
                value={typed}
                ref={typedBox}
                onChange={(event) => {
                  const next = event.target.value
                  setTyped(next)
                  const parsed = parseTypedDate(next, locale)
                  if (parsed) {
                    setMonth(parsed)
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    if (typedDay && inRange(typedDay)) {
                      pick(typedDay)
                    }
                  }
                }}
                className={cx(fieldBox({ size: 'sm' }), 'tabular-nums')}
              />
              {typedInvalid && (
                <div
                  id={`${uid}invalid`}
                  className="mt-1 text-xs text-(--theme-error-text)"
                  aria-live="polite"
                >
                  {t.invalidDate}
                </div>
              )}
            </div>
            <DayPicker
              {...(required
                ? { mode: 'single', required: true, selected: day, onSelect: pick }
                : { mode: 'single', selected: day, onSelect: pick })}
              {...(month && { month })}
              onMonthChange={setMonth}
              {...(earliest && { startMonth: earliest })}
              {...(latest && { endMonth: latest })}
              disabled={outOfRange}
              weekStartsOn={weekStartsOn}
              showOutsideDays
              fixedWeeks
              classNames={calendarClassNames}
              formatters={{
                formatCaption: (month) => caption.format(month),
                formatWeekdayName: (date) => weekday.format(date),
              }}
              labels={{
                labelDayButton: (date) => longDay.format(date),
                labelPrevious: () => t.previousMonth,
                labelNext: () => t.nextMonth,
                labelGrid: (month) => caption.format(month),
                labelWeekday: (date) => longWeekday.format(date),
              }}
              components={calendarComponents}
            />
            {!required && day && (
              <div className="flex justify-end border-t border-(--theme-border) px-3 py-2">
                <button
                  type="button"
                  className={buttonClasses({ variant: 'ghost', size: 'xs' })}
                  onClick={() => {
                    emit(undefined)
                    setOpen(false)
                  }}
                >
                  {common.clear}
                </button>
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </PopupPortal>
    </Popover.Root>
  )
  // A trigger of the host's own stands where the host puts it, as one button.
  if (trigger && !withTime) {
    return picker
  }
  return (
    <div
      className={cx(
        trigger ? 'inline-flex' : 'flex w-full',
        'items-center',
        size === 'sm' ? 'gap-1.5' : 'gap-2',
        className,
      )}
    >
      {picker}
      {withTime && (
        <TimeField
          minutes={day ? minutesOf(time) : undefined}
          earliest={sameDay(min) ? minutesOf(timeOf(min)) : undefined}
          latest={sameDay(max) ? minutesOf(timeOf(max)) : undefined}
          step={timeStep}
          disabled={disabled}
          invalid={ariaInvalid || field?.['aria-invalid']}
          size={size}
          // A time before any day is chosen lands on the day the calendar opens on.
          onPick={(minutes) => emit(day ?? opensOn, toTime(minutes))}
        />
      )}
    </div>
  )
}

/**
 * The time beside a day: a button that shows it and opens a box to type one in, over a list of
 * the day's times, as the date's button opens a box over its calendar. The list steps by the
 * field's step, or by half hours where that is finer than a quarter hour, so it stays short to
 * scroll; a typed time takes any minute the step allows, and a chosen one off the list joins it.
 */
function TimeField({
  minutes,
  earliest,
  latest,
  step,
  disabled,
  invalid,
  size,
  onPick,
}: {
  /** The time chosen, in minutes after midnight; none while no day is. */
  minutes: number | undefined
  /** The first and last times that can be chosen on the day chosen. */
  earliest: number | undefined
  latest: number | undefined
  /** Seconds the time steps by. */
  step: number
  disabled: boolean
  invalid: boolean | undefined
  size: FieldBoxSize
  onPick: (minutes: number) => void
}) {
  const t = useStrings().datePicker
  const locale = useLocale()
  const uid = useId()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  // Whether the arrow keys or the pointer moved the highlight since a key was last typed, so
  // Enter takes the time highlighted rather than the one typed.
  const [walked, setWalked] = useState(false)
  const box = useRef<HTMLInputElement>(null)

  const every = step >= 900 ? step / 60 : 30
  const times = Array.from({ length: Math.ceil(1440 / every) }, (_, index) => index * every)
  if (minutes !== undefined && !times.includes(minutes)) {
    times.push(minutes)
    times.sort((a, b) => a - b)
  }
  const inRange = (time: number) =>
    (earliest === undefined || time >= earliest) && (latest === undefined || time <= latest)
  const typedTime = typed.trim() ? parseTypedTime(typed, locale) : undefined
  const typedInvalid =
    typed.trim() !== '' &&
    (typedTime === undefined ||
      !inRange(typedTime) ||
      (step >= 60 && (typedTime * 60) % step !== 0))

  const shown = minutes === undefined ? undefined : formatTime(minutes, locale)
  const pick = (time: number) => {
    onPick(time)
    setOpen(false)
  }
  const nav = useListboxNavigation({
    items: times,
    onChoose: pick,
    open,
    loop: false,
    chooseKeys: [],
    isDisabled: (time) => !inRange(time),
  })
  // The listed time nearest one, of those that can be chosen.
  const nearest = (time: number) =>
    times.reduce(
      (best, next, index) =>
        inRange(next) && (best < 0 || Math.abs(next - time) < Math.abs((times[best] ?? 0) - time))
          ? index
          : best,
      -1,
    )

  // Opened, the list starts with the chosen time, or the nearest to now, in its middle; the
  // arrow keys keep the highlight in view from there.
  const centerHighlighted = useCallback((element: HTMLDivElement | null) => {
    const option = element?.querySelector<HTMLElement>('[data-highlighted]')
    if (element && option) {
      element.scrollTop = option.offsetTop - (element.clientHeight - option.offsetHeight) / 2
    }
  }, [])

  const onOpenChange = (next: boolean) => {
    if (next) {
      const now = new Date()
      setTyped(minutes === undefined ? '' : formatTime(minutes, locale, true))
      nav.setActive(nearest(minutes ?? now.getHours() * 60 + now.getMinutes()))
      setWalked(false)
    }
    setOpen(next)
  }

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger
        disabled={disabled}
        aria-invalid={invalid}
        // Says what the time is of, before the time it shows.
        aria-label={minutes === undefined ? undefined : `${t.time} ${shown}`}
        className={cx(
          fieldBox({ size }),
          'flex w-auto shrink-0 cursor-pointer items-center tabular-nums',
          size === 'sm' ? 'gap-1.5' : 'gap-2',
        )}
      >
        <ClockIcon
          aria-hidden="true"
          className={cx(
            'shrink-0 text-(--theme-muted-text-color)',
            size === 'sm' ? 'size-3' : 'size-3.5',
          )}
        />
        <span className={cx(minutes === undefined && 'text-(--theme-placeholder)')}>
          {shown ?? t.time}
        </span>
      </Popover.Trigger>
      <PopupPortal as={Popover.Portal}>
        <Popover.Positioner
          align="start"
          sideOffset={4}
          positionMethod="fixed"
          className={positionerClassName}
        >
          {/* As the date's: typing is the quickest way in, and the arrow keys walk the list. */}
          <Popover.Popup initialFocus={box} className={cx(panelClassName, 'w-44')}>
            <div className="border-b border-(--theme-border) p-2">
              <input
                type="text"
                role="combobox"
                aria-expanded={true}
                {...nav.hostProps}
                autoComplete="off"
                spellCheck={false}
                aria-label={t.typeTime}
                aria-invalid={typedInvalid || undefined}
                aria-describedby={typedInvalid ? `${uid}invalid` : undefined}
                placeholder={formatTime(9 * 60 + 30, locale, true)}
                value={typed}
                ref={box}
                onChange={(event) => {
                  const next = event.target.value
                  setTyped(next)
                  setWalked(false)
                  const parsed = parseTypedTime(next, locale)
                  if (parsed !== undefined && nearest(parsed) >= 0) {
                    nav.setActive(nearest(parsed))
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !walked) {
                    event.preventDefault()
                    if (typedTime !== undefined && !typedInvalid) {
                      pick(typedTime)
                    }
                    return
                  }
                  if (nav.handleKey(event)) {
                    setWalked(true)
                  }
                }}
                className={cx(fieldBox({ size: 'sm' }), 'tabular-nums')}
              />
              {typedInvalid && (
                <div
                  id={`${uid}invalid`}
                  className="mt-1 text-xs text-(--theme-error-text)"
                  aria-live="polite"
                >
                  {t.invalidTime}
                </div>
              )}
            </div>
            <div
              {...nav.listProps}
              // Named here as well as in `listProps`, so the checks see the role the name is for.
              role="listbox"
              aria-label={t.times}
              ref={centerHighlighted}
              className={cx(
                panelListClassName,
                'relative max-h-56 overflow-y-auto overscroll-contain',
              )}
            >
              {times.map((time, index) => {
                const option = nav.optionProps(index)
                return (
                  <ListboxOption
                    key={time}
                    option={{
                      ...option,
                      onMouseMove: () => {
                        option.onMouseMove()
                        setWalked(true)
                      },
                    }}
                    label={formatTime(time, locale)}
                    checked={time === minutes}
                    // Its time lines up with the typed one above it.
                    className="px-3 tabular-nums"
                  />
                )
              })}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </PopupPortal>
    </Popover.Root>
  )
}

export type CalendarProps = {
  /** The earliest and latest days that can be chosen. */
  min?: Date | undefined
  max?: Date | undefined
  /** The month it opens on, when it differs from the chosen day's. */
  defaultMonth?: Date | undefined
  /** Moves focus to the chosen day, or today, as it appears. */
  autoFocus?: boolean | undefined
} & (
  | { mode: 'single'; selected: Date | undefined; onSelect: (day: Date | undefined) => void }
  | {
      /** Two days, both included; the second click ends the range. */
      mode: 'range'
      selected: DateRange | undefined
      onSelect: (range: DateRange | undefined) => void
    }
)

const rangeClassNames: Partial<ClassNames> = {
  ...calendarClassNames,
  selected: '',
  range_start:
    '[&>button]:bg-(--theme-accent) [&>button]:text-(--theme-accent-text) [&>button]:hover:bg-(--theme-accent)',
  range_end:
    '[&>button]:bg-(--theme-accent) [&>button]:text-(--theme-accent-text) [&>button]:hover:bg-(--theme-accent)',
  range_middle: '[&>button]:bg-(--theme-accent-subtle) [&>button]:rounded-none',
}

/** The month grid DatePicker opens, for a panel that holds a calendar in place, such as a
 *  date filter's picker. Months, weekdays and labels follow the reader's locale. */
export function Calendar({ min, max, defaultMonth, autoFocus = false, ...props }: CalendarProps) {
  const t = useStrings().datePicker
  const { caption, weekday, longDay, longWeekday, weekStartsOn } = formatsFor(useLocale())
  const outOfRange: Matcher[] = [
    ...(min ? [{ before: min }] : []),
    ...(max ? [{ after: max }] : []),
  ]
  const opensOn =
    defaultMonth ??
    (props.mode === 'single' ? props.selected : props.selected?.from) ??
    nearestInRange(min, max)
  return (
    <DayPicker
      {...(props.mode === 'single'
        ? { mode: 'single', selected: props.selected, onSelect: props.onSelect }
        : { mode: 'range', selected: props.selected, onSelect: props.onSelect })}
      defaultMonth={opensOn}
      {...(min && { startMonth: min })}
      {...(max && { endMonth: max })}
      disabled={outOfRange}
      weekStartsOn={weekStartsOn}
      autoFocus={autoFocus}
      showOutsideDays
      fixedWeeks
      classNames={props.mode === 'range' ? rangeClassNames : calendarClassNames}
      formatters={{
        formatCaption: (month) => caption.format(month),
        formatWeekdayName: (date) => weekday.format(date),
      }}
      labels={{
        labelDayButton: (date) => longDay.format(date),
        labelPrevious: () => t.previousMonth,
        labelNext: () => t.nextMonth,
        labelGrid: (month) => caption.format(month),
        labelWeekday: (date) => longWeekday.format(date),
      }}
      components={calendarComponents}
    />
  )
}
