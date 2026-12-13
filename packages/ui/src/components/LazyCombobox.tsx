import { dequal } from 'dequal'
import {
  cloneElement,
  createContext,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type Ref,
  use,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { cx } from '../cx'
import { assignRef } from './assignRef'
import { Button } from './Button'
import type { ComboboxProps } from './Combobox'
import { comboboxLeaves } from './comboboxItems'
import { useFieldDisabled, useFieldLabelFor, useFieldRequired } from './Field'
import { onDemand } from './onDemand'
import { Popover } from './Popover'
import { useStrings } from './Provider'
import { Tooltip } from './Tooltip'

// Base UI's combobox outweighs a page that only shows the button, so it loads apart from it.
const comboboxModule = onDemand(() => import('./Combobox'))

/** Where a LazyCombobox below loads the Combobox from, for a story or a test that holds the
 *  download or fails it inside a component that draws one. */
export const LazyComboboxLoader = createContext(comboboxModule)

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
  const combobox = use(LazyComboboxLoader)
  const [Loaded, setLoaded] = useState(() => combobox.loaded()?.Combobox)
  const controlled = props.open !== undefined
  const [opening, setOpening] = useState(!controlled && props.defaultOpen === true)
  const [failed, setFailed] = useState(false)
  const wantsOpen = controlled ? props.open === true : opening
  // The button changes over once the list has loaded, but never under the pointer, where a press
  // could start on one button and end on the other. A focused one hands its focus on, so typing on
  // the closed button picks as the Combobox's does. Opening it changes it over at once, into the
  // open list, which takes focus itself.
  const hovered = useRef(false)
  const focused = useRef(false)
  const refocus = useRef(false)
  const triggerElement = useRef<HTMLElement | null>(null)
  const ownRef = (props.trigger.props as TriggerProps).ref
  // Each returns its cleanup, so a host's ref that returns one has it run on the swap, rather than
  // being called with null.
  const triggerRef = useCallback(
    (element: HTMLElement | null) => {
      if (!element) {
        return
      }
      triggerElement.current = element
      const unset = assignRef(ownRef, element)
      return () => {
        triggerElement.current = null
        unset()
      }
    },
    [ownRef],
  )
  const swap = useCallback(
    (keepFocus: boolean) => {
      refocus.current = keepFocus
      setLoaded(() => combobox.loaded()?.Combobox)
    },
    [combobox],
  )
  const swapWhenFree = useCallback(() => {
    if (!hovered.current && combobox.loaded()) {
      swap(focused.current)
    }
  }, [combobox, swap])
  useLayoutEffect(() => {
    if (Loaded && refocus.current) {
      refocus.current = false
      triggerElement.current?.focus({ preventScroll: true })
    }
  }, [Loaded])
  const warm = useCallback(() => {
    combobox.load().then(swapWhenFree, () => {})
  }, [combobox, swapWhenFree])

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
      () => live && swap(false),
      () => live && setFailed(true),
    )
    return () => {
      live = false
    }
  }, [combobox, Loaded, wantsOpen, failed, swap])

  if (Loaded) {
    return (
      <Loaded
        {...props}
        trigger={cloneElement(props.trigger as ReactElement<TriggerProps>, { ref: triggerRef })}
        {...(wantsOpen && !controlled && { defaultOpen: true })}
      />
    )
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
  // In a Field, the label's `for` names it and the Field's description, error, required and
  // disabled state reach it, as Base UI's field passes them to the Combobox's trigger.
  const field = useFieldLabelFor(props.id)
  const id = field ? field.id : props.id
  const fieldRequired = useFieldRequired()
  const fieldDisabled = useFieldDisabled()
  const disabled = props.disabled || fieldDisabled
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const own = props.trigger.props as TriggerProps
  const ownRef = own.ref
  const ref = useCallback(
    (element: HTMLElement | null) => {
      if (!element) {
        return
      }
      setAnchor(element)
      const unset = assignRef(ownRef, element)
      return () => {
        setAnchor(null)
        unset()
      }
    },
    [ownRef],
  )
  const dismiss = useRef(onDismiss)
  dismiss.current = onDismiss
  useEffect(() => {
    if (!waiting || !anchor) {
      return
    }
    // Held open by its host, as a filter chip just added is, it takes focus while its list loads,
    // so Escape and typing reach it rather than the page, as they would the open list's search.
    if (anchor.ownerDocument.activeElement !== anchor) {
      anchor.focus({ preventScroll: true })
    }
    // A press elsewhere gives up on it, as it would close the open list, so a list that arrives
    // later doesn't take the focus and typing the person has moved on with. Not a blur: a closing
    // menu can hand focus back to its own button just after this one took it.
    const doc = anchor.ownerDocument
    const pressed = (event: Event) => {
      if (!(event.target instanceof Node) || !anchor.contains(event.target)) {
        dismiss.current?.()
      }
    }
    doc.addEventListener('pointerdown', pressed, true)
    return () => doc.removeEventListener('pointerdown', pressed, true)
  }, [waiting, anchor])
  const labelId = `${uid}-label`
  const valueId = `${uid}-value`
  const ariaLabel = props['aria-label']
  const ariaLabelledBy = props['aria-labelledby']
  const named = Boolean(ariaLabel || ariaLabelledBy)
  const shown = shownLabel(props)
  const filled = field !== null && hasValue(props)
  const fieldInvalid = field?.['aria-invalid']
  const button = cloneElement(
    props.trigger as ReactElement<TriggerProps & Record<string, unknown>>,
    {
      ref,
      id,
      role: 'combobox',
      'aria-expanded': false,
      'aria-haspopup': 'dialog',
      'aria-labelledby': named ? `${ariaLabelledBy || labelId} ${valueId}` : undefined,
      'aria-describedby':
        [props['aria-describedby'], field?.['aria-describedby']].filter(Boolean).join(' ') ||
        undefined,
      'aria-invalid': props['aria-invalid'] || fieldInvalid || undefined,
      'aria-required': props['aria-required'] || props.required || fieldRequired,
      'aria-busy': waiting || undefined,
      tabIndex: 0,
      disabled,
      'data-disabled': disabled ? '' : undefined,
      'data-placeholder': shown === '' ? '' : undefined,
      'data-filled': filled ? '' : undefined,
      'data-invalid': fieldInvalid ? '' : undefined,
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
        } else if (event.key === 'Escape' && waiting) {
          // As the open list would, it takes Escape, rather than a dialog it sits in.
          event.preventDefault()
          event.stopPropagation()
          onDismiss?.()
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

/** Whether it holds a value, which Base UI's field marks the trigger for. */
function hasValue<Value>(props: LazyComboboxProps<Value>): boolean {
  if (props.multiple) {
    return (props.value ?? props.defaultValue ?? []).length > 0
  }
  const value = props.value === undefined ? props.defaultValue : props.value
  return value !== null && value !== undefined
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
