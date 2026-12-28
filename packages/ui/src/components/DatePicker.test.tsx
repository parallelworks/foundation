// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { Calendar, DatePicker, type DatePickerProps } from './DatePicker'
import { Field } from './Field'
import { UIProvider } from './Provider'

function Controlled({
  initial = '',
  onValueChange,
  ...props
}: Omit<DatePickerProps, 'value' | 'onValueChange'> & {
  initial?: string
  onValueChange?: (value: string) => void
}) {
  const [value, setValue] = useState(initial)
  return (
    <DatePicker
      aria-label="Starts"
      {...props}
      value={value}
      onValueChange={(next) => {
        setValue(next)
        onValueChange?.(next)
      }}
    />
  )
}

const openCalendar = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Starts' }))
  return screen.findByRole('grid')
}

const longDay = (date: Date) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'full' }).format(date)

const timeText = (hours: number, minutes: number) =>
  new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(
    new Date(2001, 10, 22, hours, minutes),
  )

const openTimes = async () => {
  fireEvent.click(screen.getByRole('button', { name: /^Time/ }))
  return screen.findByRole('listbox', { name: 'Times' })
}

const typeTime = (text: string) => {
  const box = screen.getByRole('combobox', { name: 'Type a time' })
  fireEvent.change(box, { target: { value: text } })
  fireEvent.keyDown(box, { key: 'Enter' })
}

describe('DatePicker', () => {
  it('shows the chosen day, or its prompt without one', () => {
    const { unmount } = render(<Controlled />)
    expect(screen.getByRole('button', { name: 'Starts' })).toHaveTextContent('Pick a date')
    unmount()
    render(<Controlled initial="2001-03-14" />)
    expect(screen.getByRole('button', { name: 'Starts' })).toHaveTextContent(
      new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(2001, 2, 14)),
    )
  })

  it('leaves out the year of a day this year', () => {
    const year = new Date().getFullYear()
    render(<Controlled initial={`${year}-03-14`} />)
    expect(screen.getByRole('button', { name: 'Starts' })).toHaveTextContent(
      new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(
        new Date(year, 2, 14),
      ),
    )
    expect(screen.getByRole('button', { name: 'Starts' })).not.toHaveTextContent(String(year))
  })

  it('opens from a button of the host, which says the date its own way', async () => {
    const onValueChange = vi.fn()
    render(
      <Controlled
        initial="2026-03-14"
        onValueChange={onValueChange}
        trigger={<button type="button">Due soon</button>}
      />,
    )
    expect(screen.getByRole('button', { name: 'Starts' })).toHaveTextContent('Due soon')
    const grid = await openCalendar()
    fireEvent.click(within(grid).getByRole('button', { name: longDay(new Date(2026, 2, 20)) }))
    expect(onValueChange).toHaveBeenLastCalledWith('2026-03-20')
  })

  it('takes a typed date, moving the calendar to it, and Enter picks it', async () => {
    const onValueChange = vi.fn()
    render(<Controlled initial="2026-03-14" onValueChange={onValueChange} />)
    await openCalendar()
    const box = screen.getByRole('textbox', { name: 'Type a date' })
    expect(box).toHaveFocus()
    fireEvent.change(box, { target: { value: '2027-01-05' } })
    expect(
      await screen.findByRole('grid', {
        name: new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(
          new Date(2027, 0, 5),
        ),
      }),
    ).toBeInTheDocument()
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onValueChange).toHaveBeenLastCalledWith('2027-01-05')
  })

  it('says when the typed text is no day it can take', async () => {
    const onValueChange = vi.fn()
    render(<Controlled initial="2026-03-14" max="2026-12-31" onValueChange={onValueChange} />)
    await openCalendar()
    const box = screen.getByRole('textbox', { name: 'Type a date' })
    fireEvent.change(box, { target: { value: '2027-01-05' } })
    expect(box).toHaveAccessibleDescription('Not a date that can be chosen')
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onValueChange).not.toHaveBeenCalled()
  })

  it('picks a day from the calendar as yyyy-MM-dd, and closes', async () => {
    const onValueChange = vi.fn()
    render(<Controlled initial="2026-03-14" onValueChange={onValueChange} />)
    const grid = await openCalendar()
    fireEvent.click(within(grid).getByRole('button', { name: longDay(new Date(2026, 2, 20)) }))
    expect(onValueChange).toHaveBeenLastCalledWith('2026-03-20')
    await waitFor(() => expect(screen.queryByRole('grid')).not.toBeInTheDocument())
  })

  it('keeps the time when the day changes, as datetime-local does', async () => {
    const onValueChange = vi.fn()
    render(<Controlled withTime initial="2026-03-14T09:30" onValueChange={onValueChange} />)
    expect(screen.getByRole('button', { name: `Time ${timeText(9, 30)}` })).toBeInTheDocument()
    const grid = await openCalendar()
    fireEvent.click(within(grid).getByRole('button', { name: longDay(new Date(2026, 2, 2)) }))
    expect(onValueChange).toHaveBeenLastCalledWith('2026-03-02T09:30')
    await waitFor(() => expect(screen.queryByRole('grid')).not.toBeInTheDocument())
    await openTimes()
    typeTime('17:45')
    expect(onValueChange).toHaveBeenLastCalledWith('2026-03-02T17:45')
  })

  it('opens its times on the chosen one, takes a click, and the arrow keys walk them', async () => {
    const onValueChange = vi.fn()
    render(<Controlled withTime initial="2026-03-14T09:30" onValueChange={onValueChange} />)
    let times = await openTimes()
    expect(screen.getByRole('combobox', { name: 'Type a time' })).toHaveValue(timeText(9, 30))
    const chosen = within(times).getByRole('option', { name: timeText(9, 30) })
    expect(chosen).toHaveAttribute('aria-checked', 'true')
    expect(chosen).toHaveAttribute('data-highlighted')
    fireEvent.click(within(times).getByRole('option', { name: timeText(14, 0) }))
    expect(onValueChange).toHaveBeenLastCalledWith('2026-03-14T14:00')
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
    times = await openTimes()
    const box = screen.getByRole('combobox', { name: 'Type a time' })
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(box).toHaveAttribute(
      'aria-activedescendant',
      within(times).getByRole('option', { name: timeText(14, 30) }).id,
    )
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onValueChange).toHaveBeenLastCalledWith('2026-03-14T14:30')
  })

  it('lists half hours, a quarter-hour step by quarter hours, and a chosen time off them', async () => {
    const { unmount } = render(<Controlled withTime initial="2026-03-14T23:59" />)
    let times = await openTimes()
    expect(within(times).getAllByRole('option')).toHaveLength(49)
    expect(within(times).getByRole('option', { name: timeText(23, 59) })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    unmount()
    render(<Controlled withTime timeStep={900} initial="2026-03-14T09:30" />)
    times = await openTimes()
    expect(within(times).getAllByRole('option')).toHaveLength(96)
    // A typed time off the step is refused, as a time input's step refuses it.
    fireEvent.change(screen.getByRole('combobox', { name: 'Type a time' }), {
      target: { value: '9:10' },
    })
    expect(screen.getByText('Not a time that can be chosen')).toBeInTheDocument()
  })

  it('offers no day outside min and max, and bounds the time on their days', async () => {
    render(
      <Controlled
        withTime
        initial="2026-03-14T12:00"
        min="2026-03-14T08:00"
        max="2026-03-20T18:00"
      />,
    )
    const times = await openTimes()
    expect(within(times).getByRole('option', { name: timeText(7, 30) })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(within(times).getByRole('option', { name: timeText(8, 0) })).not.toHaveAttribute(
      'aria-disabled',
    )
    expect(within(times).getByRole('option', { name: timeText(23, 30) })).not.toHaveAttribute(
      'aria-disabled',
    )
    const box = screen.getByRole('combobox', { name: 'Type a time' })
    fireEvent.change(box, { target: { value: '7:00' } })
    expect(box).toHaveAccessibleDescription('Not a time that can be chosen')
    fireEvent.keyDown(box, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
    const grid = await openCalendar()
    expect(
      within(grid).getByRole('button', { name: longDay(new Date(2026, 2, 13)) }),
    ).toBeDisabled()
    expect(
      within(grid).getByRole('button', { name: longDay(new Date(2026, 2, 21)) }),
    ).toBeDisabled()
    expect(
      within(grid).getByRole('button', { name: longDay(new Date(2026, 2, 16)) }),
    ).not.toBeDisabled()
  })

  it("opens without a day on today's month, or the range's end today is past", async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 5, 15, 12))
    const caption = (date: Date) =>
      new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(date)
    const opensOn = async (props: Partial<DatePickerProps>, month: Date) => {
      const { unmount } = render(<Controlled {...props} />)
      expect(await openCalendar()).toHaveAccessibleName(caption(month))
      unmount()
    }
    try {
      await opensOn({ min: '2026-01-01', max: '2026-12-31' }, new Date(2026, 5, 15))
      await opensOn({ max: '2026-03-14' }, new Date(2026, 2, 14))
      await opensOn({ min: '2026-09-20' }, new Date(2026, 8, 20))
    } finally {
      vi.useRealTimers()
    }
  })

  it('takes a time before any day on the day it opens on', async () => {
    const onValueChange = vi.fn()
    render(<Controlled withTime max="2001-03-14T18:00" onValueChange={onValueChange} />)
    expect(screen.getByRole('button', { name: 'Time' })).toBeInTheDocument()
    await openTimes()
    typeTime('10:00')
    expect(onValueChange).toHaveBeenLastCalledWith('2001-03-14T10:00')
  })

  it('says it is required in its description, as a button takes no aria-required', () => {
    render(
      <>
        <Field label="Starts" required description="The first day">
          <DatePicker value="" onValueChange={() => {}} />
        </Field>
        <Field label="Ends">
          <DatePicker value="" onValueChange={() => {}} />
        </Field>
        <DatePicker aria-label="Due" aria-required value="" onValueChange={() => {}} />
      </>,
    )
    const starts = screen.getByRole('button', { name: 'Starts' })
    expect(starts).toHaveAccessibleDescription('Required The first day')
    expect(starts).not.toHaveAttribute('aria-required')
    expect(screen.getByRole('button', { name: 'Ends' })).not.toHaveAttribute('aria-describedby')
    expect(screen.getByRole('button', { name: 'Due' })).toHaveAccessibleDescription('Required')
  })

  it('clears unless required', async () => {
    const onValueChange = vi.fn()
    const { unmount } = render(<Controlled initial="2026-03-14" onValueChange={onValueChange} />)
    await openCalendar()
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(onValueChange).toHaveBeenLastCalledWith('')
    unmount()
    render(<Controlled initial="2026-03-14" required />)
    await openCalendar()
    expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument()
  })

  it("names days and months in the provider's locale", async () => {
    render(
      <UIProvider locale="de-DE">
        <Controlled initial="2025-03-14" />
      </UIProvider>,
    )
    expect(screen.getByRole('button', { name: 'Starts' })).toHaveTextContent('14.03.2025')
    const grid = await openCalendar()
    expect(grid).toHaveAccessibleName('März 2025')
    // The typed box reads the locale's own order.
    expect(screen.getByRole('textbox', { name: 'Type a date' })).toHaveValue('14.03.2025')
    // Weeks start on Monday there, where the browser reports it.
    expect(grid.querySelector('thead th')).toHaveAttribute('aria-label', 'Montag')
  })

  it("writes times in the provider's locale", () => {
    render(
      <UIProvider locale="de-DE">
        <Controlled withTime initial="2025-03-14T21:30" />
      </UIProvider>,
    )
    expect(screen.getByRole('button', { name: 'Time 21:30' })).toBeInTheDocument()
  })

  it("names a standalone calendar's months and weekdays in the provider's locale too", () => {
    render(
      <UIProvider locale="de-DE">
        <Calendar mode="single" selected={new Date(2026, 2, 14)} onSelect={() => {}} />
      </UIProvider>,
    )
    const grid = screen.getByRole('grid')
    expect(grid).toHaveAccessibleName('März 2026')
    expect(grid.querySelector('thead th')).toHaveAttribute('aria-label', 'Montag')
  })
})
