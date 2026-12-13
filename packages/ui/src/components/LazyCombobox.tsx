import { dequal } from 'dequal'
import {
  cloneElement,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { cx } from '../cx'
import { Button } from './Button'
import type { ComboboxProps } from './Combobox'
import { comboboxLeaves } from './comboboxItems'
import { useFieldControlId, useFieldRequired } from './Field'
import { onDemand } from './onDemand'
import { Popover } from './Popover'
import { useStrings } from './Provider'
import { Tooltip } from './Tooltip'

// Base UI's combobox outweighs a page that only shows the button, so it loads apart from it.
const combobox = onDemand(() => import('./Combobox'))

/** Runs `run` once the page is idle, or soon where the browser can't tell; returns its cancel. */
function whenIdle(run: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const handle = requestIdleCallback(run, { timeout: 2000 })
    return () => cancelIdleCallback(handle)
  }
  const handle = setTimeout(run, 200)
  return () => clearTimeout(handle)
}

export type LazyComboboxProps<Value = string> = ComboboxProps<Value> & {
  /** The button that opens it, drawn at once. It receives the trigger's props and ref, so it
   *  must pass them to its element. */
  trigger: ReactElement
}

interface TriggerProps {
  ref?: Ref<HTMLElement>
  className?: string
  onClick?: (event: MouseEvent<HTMLElement>) => void
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void
  onPointerEnter?: (event: PointerEvent<HTMLElement>) => void
  onPointerLeave?: (event: PointerEvent<HTMLElement>) => void
  onFocus?: (event: FocusEvent<HTMLElement>) => void
  onBlur?: (event: FocusEvent<HTMLElement>) => void
}

/** A Combobox opened from a button, for a picker always in view whose list opens now and then,
 *  such as a toolbar's model picker. The button draws at once and its list's code loads apart:
 *  once the page is idle, as the pointer or focus reaches the button, or as it opens. From then
 *  on it is a Combobox, taking the same props. */
export function LazyCombobox<Value = string>(props: LazyComboboxProps<Value>) {
  const [Loaded, setLoaded] = useState(() => combobox.loaded()?.Combobox)
  const controlled = props.open !== undefined
  const [opening, setOpening] = useState(!controlled && props.defaultOpen === true)
  const [failed, setFailed] = useState(false)
  const wantsOpen = controlled ? props.open === true : opening
  // The button only changes over while nobody is on it, so the change never drops focus, a
  // press or a hover; opening it changes it over at once, into the open list.
  const hovered = useRef(false)
  const focused = useRef(false)
  const swap = useCallback(() => setLoaded(() => combobox.loaded()?.Combobox), [])
  const swapWhenFree = useCallback(() => {
    if (!hovered.current && !focused.current && combobox.loaded()) {
      swap()
    }
  }, [swap])
  const warm = useCallback(() => {
    combobox.load().then(swapWhenFree, () => {})
  }, [swapWhenFree])

  useEffect(() => {
    if (Loaded) {
      return
    }
    // A failure here shows when it opens, which loads it again.
    return whenIdle(warm)
  }, [Loaded, warm])

  useEffect(() => {
    if (Loaded || !wantsOpen || failed) {
      return
    }
    let live = true
    combobox.load().then(
      () => live && swap(),
      () => live && setFailed(true),
    )
    return () => {
      live = false
    }
  }, [Loaded, wantsOpen, failed, swap])

  if (Loaded) {
    return <Loaded {...props} {...(wantsOpen && !controlled && { defaultOpen: true })} />
  }
  return (
    <LazyComboboxStandIn
      {...props}
      waiting={wantsOpen && !failed}
      failed={failed && wantsOpen}
      onOpen={() => {
        if (props.disabled || (wantsOpen && !failed)) {
          return
        }
        setFailed(false)
        setOpening(true)
        props.onOpenChange?.(true)
      }}
      onDismiss={() => {
        setFailed(false)
        setOpening(false)
        props.onOpenChange?.(false)
      }}
      onRetry={() => setFailed(false)}
      onPointer={(over, event) => {
        // A touch's pointer leaves before its click, which must land on the button it pressed.
        if (event.pointerType === 'mouse') {
          hovered.current = over
        }
        if (over) {
          warm()
        } else {
          swapWhenFree()
        }
      }}
      onFocusChange={(on) => {
        focused.current = on
        if (on) {
          warm()
        } else {
          swapWhenFree()
        }
      }}
    />
  )
}

/** The button as the Combobox draws it, closed, with what it says while the list loads or
 *  once its download failed. */
export function LazyComboboxStandIn<Value>({
  waiting,
  failed,
  onOpen,
  onDismiss,
  onRetry,
  onPointer,
  onFocusChange,
  ...props
}: LazyComboboxProps<Value> & {
  /** The list is downloading. */
  waiting: boolean
  /** The list's download failed. */
  failed: boolean
  onOpen?: () => void
  onDismiss?: () => void
  onRetry?: () => void
  onPointer?: (over: boolean, event: PointerEvent<HTMLElement>) => void
  onFocusChange?: (focused: boolean) => void
}) {
  const { common, dropdown: t } = useStrings()
  const uid = useId()
  const id = useFieldControlId(props.id)
  const fieldRequired = useFieldRequired()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const own = props.trigger.props as TriggerProps
  const ownRef = own.ref
  const ref = useCallback(
    (element: HTMLElement | null) => {
      setAnchor(element)
      if (typeof ownRef === 'function') {
        ownRef(element)
      } else if (ownRef) {
        ownRef.current = element
      }
    },
    [ownRef],
  )
  const labelId = `${uid}-label`
  const valueId = `${uid}-value`
  const ariaLabel = props['aria-label']
  const ariaLabelledBy = props['aria-labelledby']
  const named = Boolean(ariaLabel || ariaLabelledBy)
  const shown = shownLabel(props)
  const button = cloneElement(
    props.trigger as ReactElement<TriggerProps & Record<string, unknown>>,
    {
      ref,
      id,
      role: 'combobox',
      'aria-expanded': false,
      'aria-haspopup': 'dialog',
      'aria-labelledby': named ? `${ariaLabelledBy || labelId} ${valueId}` : undefined,
      'aria-describedby': props['aria-describedby'],
      'aria-invalid': props['aria-invalid'] || undefined,
      'aria-required': props['aria-required'] || props.required || fieldRequired,
      'aria-busy': waiting || undefined,
      tabIndex: 0,
      disabled: props.disabled,
      'data-disabled': props.disabled ? '' : undefined,
      'data-placeholder': shown === '' ? '' : undefined,
      className: cx(own.className, waiting && 'animate-pulse cursor-progress'),
      onClick: (event: MouseEvent<HTMLElement>) => {
        own.onClick?.(event)
        onOpen?.()
      },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        own.onKeyDown?.(event)
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          onOpen?.()
        }
      },
      onPointerEnter: (event: PointerEvent<HTMLElement>) => {
        own.onPointerEnter?.(event)
        onPointer?.(true, event)
      },
      onPointerLeave: (event: PointerEvent<HTMLElement>) => {
        own.onPointerLeave?.(event)
        onPointer?.(false, event)
      },
      onFocus: (event: FocusEvent<HTMLElement>) => {
        own.onFocus?.(event)
        onFocusChange?.(true)
      },
      onBlur: (event: FocusEvent<HTMLElement>) => {
        own.onBlur?.(event)
        onFocusChange?.(false)
      },
    },
  )
  return (
    <>
      {named && (
        <>
          {ariaLabel && !ariaLabelledBy && (
            <span id={labelId} hidden>
              {ariaLabel}
            </span>
          )}
          <span id={valueId} hidden>
            {shown}
          </span>
        </>
      )}
      <Tooltip content={props.triggerTooltip}>{button}</Tooltip>
      {failed && anchor && (
        <Popover
          at={anchor}
          open
          onOpenChange={(open) => {
            if (!open) {
              onDismiss?.()
            }
          }}
          side="bottom"
          align={props.align ?? 'start'}
          aria-label={ariaLabel}
          className="w-64"
        >
          <div className="flex items-center justify-between gap-x-3">
            <span role="alert" className="text-xs text-(--theme-error-text)">
              {t.optionsFailed}
            </span>
            <Button variant="secondary" size="sm" onClick={onRetry}>
              {common.retry}
            </Button>
          </div>
        </Popover>
      )}
    </>
  )
}

/** What the button names as chosen, as the Combobox names it. */
function shownLabel<Value>(props: LazyComboboxProps<Value>): string {
  const equal = props.isItemEqualToValue ?? dequal
  const toLabel = props.itemToStringLabel ?? String
  const leaves = comboboxLeaves(props.items)
  const labelOf = (value: Value) => {
    const leaf = leaves.find((item) => equal(typeof item === 'string' ? item : item.value, value))
    return leaf === undefined ? toLabel(value) : typeof leaf === 'string' ? leaf : leaf.label
  }
  if (props.multiple) {
    return (props.value ?? props.defaultValue ?? []).map(labelOf).join(', ')
  }
  const value = props.value === undefined ? props.defaultValue : props.value
  return value === null || value === undefined ? '' : labelOf(value)
}
