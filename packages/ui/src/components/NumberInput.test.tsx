// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { NumberInput, type NumberInputProps } from './NumberInput'

function Controlled({
  initial = null,
  onValueChange,
  ...props
}: Omit<NumberInputProps, 'value'> & { initial?: number | null }) {
  const [value, setValue] = useState<number | null>(initial)
  return (
    <NumberInput
      aria-label="Total"
      {...props}
      value={value}
      onValueChange={(next, details) => {
        setValue(next)
        onValueChange?.(next, details)
      }}
    />
  )
}

describe('NumberInput', () => {
  it('reports a typed number, and null once cleared', () => {
    const onValueChange = vi.fn()
    render(<Controlled onValueChange={onValueChange} />)
    const input = screen.getByRole('textbox', { name: 'Total' })
    fireEvent.change(input, { target: { value: '42' } })
    expect(onValueChange).toHaveBeenLastCalledWith(42, expect.anything())
    fireEvent.change(input, { target: { value: '' } })
    expect(onValueChange).toHaveBeenLastCalledWith(null, expect.anything())
  })

  it('formats as Intl does, keeping every digit unless the format limits them', () => {
    render(<Controlled initial={1234567.891} format={{ useGrouping: true }} />)
    expect(screen.getByRole('textbox', { name: 'Total' })).toHaveValue('1,234,567.891')
  })

  it('shows a currency', () => {
    render(<Controlled initial={1500} format={{ style: 'currency', currency: 'USD' }} />)
    expect(screen.getByRole('textbox', { name: 'Total' })).toHaveValue('$1500.00')
  })

  it('steps within its range with the buttons', () => {
    const onValueChange = vi.fn()
    render(<Controlled initial={9} max={10} step={2} onValueChange={onValueChange} />)
    fireEvent.click(screen.getByRole('button', { name: /increase/i }))
    expect(onValueChange).toHaveBeenLastCalledWith(10, expect.anything())
  })

  it('leaves the steppers out on request', () => {
    render(<Controlled steppers={false} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('marks the input invalid and required for assistive technology', () => {
    render(<Controlled aria-invalid aria-required />)
    const input = screen.getByRole('textbox', { name: 'Total' })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAttribute('aria-required', 'true')
    expect(input).not.toHaveAttribute('required')
  })
})

describe('NumberInput commas and points', () => {
  function type(input: HTMLElement, text: string) {
    for (let i = 1; i <= text.length; i++) {
      fireEvent.change(input, { target: { value: text.slice(0, i) } })
    }
  }

  function paste(input: HTMLElement, text: string) {
    fireEvent.paste(input, { clipboardData: { getData: () => text } })
  }

  const box = () => screen.getByRole('textbox', { name: 'Total' })

  it.each([
    ['en-US', '1,250', 1250],
    ['en-US', '1,234,567.5', 1234567.5],
    ['en-US', '12.5', 12.5],
    ['en-IN', '12,34,567', 1234567],
    ['de-DE', '12,5', 12.5],
    ['de-DE', '1.250,5', 1250.5],
    ['de-DE', '12.5', 12.5],
    ['de-DE', '1,234.56', 1234.56],
    ['fr-FR', '12,5', 12.5],
    ['de-CH', '12.5', 12.5],
  ])('reads %s %s, typed and pasted', (locale, text, expected) => {
    const onValueChange = vi.fn()
    const { unmount } = render(<Controlled locale={locale} onValueChange={onValueChange} />)
    type(box(), text)
    fireEvent.blur(box())
    expect(onValueChange.mock.lastCall?.[0]).toBe(expected)
    expect(box()).not.toHaveAttribute('aria-invalid')
    unmount()
    onValueChange.mockClear()
    render(<Controlled locale={locale} onValueChange={onValueChange} />)
    paste(box(), text)
    fireEvent.blur(box())
    expect(onValueChange.mock.lastCall?.[0]).toBe(expected)
  })

  it.each([
    ['en-US', '12,5'],
    ['en-US', '0,125'],
    ['en-US', ',5'],
    ['en-US', '1,25,0'],
    ['en-US', '1.234,56'],
    ['en-US', '1.234.567'],
    ['en-US', '12，5'],
    ['de-DE', '1,250,000'],
    ['de-CH', '12,5'],
  ])('reads no number from %s %s, and keeps it as typed', (locale, text) => {
    for (const enter of [type, paste]) {
      const onValueChange = vi.fn()
      const onValueCommitted = vi.fn()
      const { unmount } = render(
        <Controlled
          locale={locale}
          onValueChange={onValueChange}
          onValueCommitted={onValueCommitted}
        />,
      )
      fireEvent.focus(box())
      enter(box(), text)
      expect(onValueChange.mock.lastCall?.[0]).toBeNull()
      fireEvent.blur(box())
      expect(onValueChange.mock.lastCall?.[0]).toBeNull()
      expect(onValueCommitted).not.toHaveBeenCalled()
      expect(box()).toHaveValue(text)
      expect(box()).toHaveAttribute('aria-invalid', 'true')
      unmount()
    }
  })

  it('reads a pasted amount grouped by spaces, whose comma is its decimal mark', () => {
    const onValueChange = vi.fn()
    render(<Controlled locale="en-US" onValueChange={onValueChange} />)
    paste(box(), '1 234,56')
    fireEvent.blur(box())
    expect(onValueChange.mock.lastCall?.[0]).toBe(1234.56)
  })

  it('reads a grouped de-DE box as it shows it: a point is a thousands separator', () => {
    const onValueChange = vi.fn()
    render(
      <Controlled locale="de-DE" format={{ useGrouping: true }} onValueChange={onValueChange} />,
    )
    type(box(), '1.250')
    expect(onValueChange.mock.lastCall?.[0]).toBe(1250)
    type(box(), '12.5')
    expect(onValueChange.mock.lastCall?.[0]).toBeNull()
  })

  it('keeps reading a grouped number while its digits are edited', () => {
    const onValueChange = vi.fn()
    render(
      <Controlled
        locale="en-US"
        initial={1234}
        format={{ useGrouping: true }}
        onValueChange={onValueChange}
      />,
    )
    fireEvent.change(box(), { target: { value: '1,23' } })
    expect(onValueChange.mock.lastCall?.[0]).toBe(123)
    fireEvent.change(box(), { target: { value: '1,23.5' } })
    expect(onValueChange.mock.lastCall?.[0]).toBe(123.5)
    fireEvent.blur(box())
    expect(box()).toHaveValue('123.5')
  })

  it('takes a correction, a paste and a step after text it could not read', () => {
    const onValueChange = vi.fn()
    render(<Controlled locale="en-US" min={1} onValueChange={onValueChange} />)
    type(box(), '12,5')
    fireEvent.blur(box())
    fireEvent.change(box(), { target: { value: '12.5' } })
    expect(onValueChange.mock.lastCall?.[0]).toBe(12.5)
    expect(box()).not.toHaveAttribute('aria-invalid')
    fireEvent.change(box(), { target: { value: '12,5' } })
    fireEvent.blur(box())
    // The browser pastes into the kept text itself, which reaches the box as a change.
    expect(fireEvent.paste(box(), { clipboardData: { getData: () => '00' } })).toBe(true)
    fireEvent.change(box(), { target: { value: '12,500' } })
    expect(onValueChange.mock.lastCall?.[0]).toBe(12500)
    fireEvent.change(box(), { target: { value: '12,5' } })
    fireEvent.blur(box())
    fireEvent.click(screen.getByRole('button', { name: /increase/i }))
    expect(onValueChange.mock.lastCall?.[0]).toBe(1)
    expect(box()).toHaveValue('1')
  })

  it('never steps from the number it would have misread', () => {
    const onValueChange = vi.fn()
    render(<Controlled locale="en-US" onValueChange={onValueChange} />)
    type(box(), '12,5')
    fireEvent.keyDown(box(), { key: 'ArrowUp' })
    expect(onValueChange.mock.lastCall?.[0]).toBeNull()
    expect(box()).toHaveValue('12,5')
  })

  it('shows a value set from outside in place of text it could not read', () => {
    const props = { 'aria-label': 'Total', locale: 'en-US' }
    const { rerender } = render(<NumberInput {...props} value={null} />)
    type(box(), '12,5')
    fireEvent.blur(box())
    expect(box()).toHaveValue('12,5')
    rerender(<NumberInput {...props} value={40} />)
    expect(box()).toHaveValue('40')
    expect(box()).not.toHaveAttribute('aria-invalid')
  })

  it('goes back to the value of a host that takes no null', () => {
    render(<NumberInput aria-label="Total" locale="en-US" value={8} />)
    type(box(), '12,5')
    fireEvent.blur(box())
    expect(box()).toHaveValue('8')
    expect(box()).not.toHaveAttribute('aria-invalid')
  })

  it('holds its own value without one from the host', () => {
    render(<NumberInput aria-label="Total" locale="en-US" name="total" defaultValue={8} />)
    const submitted = () => document.querySelector<HTMLInputElement>('input[name=total]')
    expect(submitted()).toHaveValue(8)
    type(box(), '1,250')
    fireEvent.blur(box())
    expect(submitted()).toHaveValue(1250)
    fireEvent.change(box(), { target: { value: '12,5' } })
    fireEvent.blur(box())
    expect(submitted()).toHaveValue(null)
    expect(box()).toHaveValue('12,5')
  })
})
