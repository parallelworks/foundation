import { NumberField } from '@base-ui/react/number-field'
import { useEffect, useReducer, useRef, useState } from 'react'
import { cx } from '../cx'
import { ChevronDownIcon, ChevronUpIcon } from '../icons'
import { useFieldControlId, useFieldRequired } from './Field'
import { type FieldBoxSize, fieldBox } from './fieldBox'
import { entersGroupMark, marksFit } from './numberMarks'

export interface NumberInputProps
  extends Omit<NumberField.Root.Props, 'className' | 'children' | 'render'> {
  /** How the value reads in the box: grouping, currency, units, percent. Intl's own options, so
   *  `{ style: 'currency', currency: 'USD' }` or `{ style: 'unit', unit: 'gigabyte' }`. Digits
   *  are kept as typed unless the format limits them, and grouping is off unless it turns it on. */
  format?: Intl.NumberFormatOptions | undefined
  placeholder?: string | undefined
  /** Up and down buttons beside the value. */
  steppers?: boolean | undefined
  autoFocus?: boolean | undefined
  'aria-label'?: string | undefined
  'aria-labelledby'?: string | undefined
  'aria-describedby'?: string | undefined
  'aria-invalid'?: boolean | undefined
  /** Marks the field required for assistive technology without the native check `required` adds. */
  'aria-required'?: boolean | undefined
  /** `sm` for dense places such as toolbars and table cells, `lg` for a form that stands alone,
   *  such as sign-in. */
  size?: FieldBoxSize | undefined
  /** Applied to the box around the input and its steppers, such as a width. */
  className?: string | undefined
}

const stepperClassName =
  'flex flex-1 items-center justify-center px-1 text-(--theme-muted-text-color) hover:text-(--theme-app) cursor-pointer data-disabled:cursor-not-allowed data-disabled:opacity-40'

/** A number field: typing, arrow keys and the steppers move the value within `min` and `max`
 *  by `step`, and `format` shows it as Intl formats it in the reader's locale. The value is a
 *  number, or null while the box is empty or holds a comma or a point that can't be read, such
 *  as `12,5` in English: that text stays in the box, marked invalid, until it is changed. */
export function NumberInput({
  format,
  placeholder,
  steppers = true,
  autoFocus,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  'aria-required': ariaRequired,
  size = 'md',
  className,
  ...rootProps
}: NumberInputProps) {
  const id = useFieldControlId(rootProps.id)
  const fieldRequired = useFieldRequired()
  const { value: valueProp, defaultValue, onValueChange, ...fieldProps } = rootProps
  const { locale } = rootProps
  const shownFormat = { maximumFractionDigits: 20, useGrouping: false, ...format }
  const [ownValue, setOwnValue] = useState<number | null>(defaultValue ?? null)
  const value = valueProp === undefined ? ownValue : valueProp
  const inputRef = useRef<HTMLInputElement>(null)
  // The text was typed or pasted with a mark of its own, rather than one `format` put there.
  const hasEnteredMark = useRef(false)
  const isUnreadable = useRef(false)
  // Unreadable text left in the box: the field itself would clear it, as the value is null.
  const [keptText, setKeptText] = useState<string | null>(null)

  const [, redraw] = useReducer((count: number) => count + 1, 0)

  const readText = (before: string, after: string) => {
    hasEnteredMark.current =
      /[.,，．]/.test(after) &&
      (hasEnteredMark.current || entersGroupMark(before, after, locale, shownFormat))
    isUnreadable.current = hasEnteredMark.current && !marksFit(after, locale, shownFormat)
  }

  // A value set from outside replaces the text.
  useEffect(() => {
    if (value !== null && keptText !== null) {
      hasEnteredMark.current = false
      setKeptText(null)
    }
  }, [value, keptText])

  const changeValue = (next: number | null, details: NumberField.Root.ChangeEventDetails) => {
    const isEntry = details.reason === 'input-change' || details.reason === 'input-paste'
    if (!isUnreadable.current) {
      if (!isEntry) {
        hasEnteredMark.current = false
      }
      setKeptText(null)
      onValueChange?.(next, details)
      if (!details.isCanceled) {
        setOwnValue(next)
      }
      return
    }
    if (isEntry) {
      onValueChange?.(null, details)
      if (!details.isCanceled) {
        setOwnValue(null)
      }
    } else {
      // Leaving the box or stepping would take the number the field read.
      isUnreadable.current = false
      hasEnteredMark.current = value === null
      setKeptText(value === null ? (inputRef.current?.value ?? null) : null)
      // The field puts back a value the host kept only once it draws again.
      redraw()
    }
    details.cancel()
  }

  return (
    <NumberField.Root
      {...fieldProps}
      id={id}
      format={shownFormat}
      value={value}
      onValueChange={changeValue}
    >
      <NumberField.Group
        className={cx(fieldBox({ size, within: true, padded: false }), 'relative', className)}
      >
        <NumberField.Input
          {...(keptText !== null && { value: keptText })}
          ref={inputRef}
          onChange={(event) => {
            const input = event.currentTarget
            // React keeps the attribute at the text the box showed before this change.
            readText(input.defaultValue, input.value)
            setKeptText(null)
          }}
          onPaste={(event) => {
            const input = event.currentTarget
            if (input.readOnly || input.disabled) {
              return
            }
            if (keptText !== null) {
              // The field no longer holds the kept text, so the browser pastes into it.
              event.preventBaseUIHandler()
              return
            }
            const start = input.selectionStart ?? input.value.length
            const end = input.selectionEnd ?? start
            const pasted = event.clipboardData.getData('text/plain')
            readText(input.value, input.value.slice(0, start) + pasted + input.value.slice(end))
          }}
          onBlur={(event) => {
            if (keptText !== null) {
              return
            }
            const text = event.currentTarget.value
            isUnreadable.current = hasEnteredMark.current && !marksFit(text, locale, shownFormat)
            if (!isUnreadable.current) {
              hasEnteredMark.current = false
            }
          }}
          placeholder={placeholder}
          autoFocus={autoFocus}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          aria-describedby={ariaDescribedBy}
          aria-invalid={ariaInvalid || keptText !== null || undefined}
          aria-required={ariaRequired || fieldRequired}
          data-1p-ignore
          className={cx(
            'h-full w-full min-w-0 bg-transparent tabular-nums outline-none',
            size === 'sm' ? 'px-2' : 'px-3',
            steppers && 'pr-6',
          )}
        />
        {steppers && (
          <div className="absolute inset-y-0 right-0 flex flex-col">
            <NumberField.Increment className={stepperClassName}>
              <ChevronUpIcon aria-hidden="true" className="size-3" />
            </NumberField.Increment>
            <NumberField.Decrement className={stepperClassName}>
              <ChevronDownIcon aria-hidden="true" className="size-3" />
            </NumberField.Decrement>
          </div>
        )}
      </NumberField.Group>
    </NumberField.Root>
  )
}
