import {
  type ComponentType,
  createContext,
  type ReactNode,
  type Ref,
  type RefObject,
  use,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react'

// The element the reader last pressed, pointed at, focused or typed in. Whatever
// popup they open next opens from it, whether its trigger is a shared component's
// or a host's own, so it stands in for the trigger.
let lastTarget: Element | null = null
let tracking = false

const remember = (event: Event) => {
  if (event.target instanceof Element) {
    lastTarget = event.target
  }
}

function track() {
  if (tracking) {
    return
  }
  tracking = true
  for (const type of ['pointerdown', 'pointerover', 'focusin', 'keydown', 'contextmenu']) {
    document.addEventListener(type, remember, { capture: true, passive: true })
  }
}

function subscribe(onChange: () => void) {
  track()
  document.addEventListener('fullscreenchange', onChange)
  return () => document.removeEventListener('fullscreenchange', onChange)
}

function fullscreenElement(): HTMLElement | undefined {
  const element = document.fullscreenElement
  return element instanceof HTMLElement ? element : undefined
}

/** The innermost `<dialog>` shown with `showModal()` that holds the node. */
function modalDialogAround(node: Element | null): HTMLDialogElement | undefined {
  for (
    let dialog = node?.closest('dialog');
    dialog;
    dialog = dialog.parentElement?.closest('dialog')
  ) {
    if (dialog.open && dialog.matches(':modal')) {
      return dialog
    }
  }
  return undefined
}

/** Where a popup opening now from `trigger` belongs. A modal dialog sits in the
 *  browser's top layer, above any z-index, and leaves the rest of the page inert,
 *  so a popup portaled to the body would open under it, out of reach. Focus stays
 *  inside the dialog, so it also places a popup opened by code rather than by the
 *  reader. A fullscreen element is all the browser shows. Null when neither
 *  applies, and the popup goes in the one it opened from, or the body. */
export function popupContainerFor(trigger: Element | null): HTMLElement | null {
  return (
    modalDialogAround(trigger?.isConnected ? trigger : null) ??
    modalDialogAround(document.activeElement) ??
    fullscreenElement() ??
    null
  )
}

// Inside a dialog the portal is a fixed point at the viewport's corner: a modal
// dialog scrolls its overflow, which would clip a popup placed within its box.
const portalClassName =
  '[dialog>&]:fixed [dialog>&]:top-0 [dialog>&]:left-0 [dialog>&]:z-(--layer-popover)'

/** The portal of the popup around this one, so a popup opened from another sits in it. */
const EnclosingPortal = createContext<RefObject<HTMLElement | null> | null>(null)

/** Where a popup's portal mounts, read as it mounts, which is when its popup opens. It is never
 *  null: Base UI takes a null ref as one not attached yet, and opens the popup only after waiting
 *  for it. A portal finds its container again only when the ref changes, so entering or leaving
 *  fullscreen gives a new one, and a popup open meanwhile moves with it. */
function usePopupContainer(): RefObject<HTMLElement | null> {
  const enclosing = use(EnclosingPortal)
  const fullscreen = useSyncExternalStore(subscribe, fullscreenElement, () => undefined)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of fullscreen element moves the popup.
  return useMemo(
    () => ({
      get current() {
        return popupContainerFor(lastTarget) ?? enclosing?.current ?? document.body
      },
    }),
    [enclosing, fullscreen],
  )
}

export interface PopupPortalProps {
  /** The popup's own Base UI portal, such as `Popover.Portal`. */
  as: ComponentType<{
    ref?: Ref<HTMLDivElement>
    container?: RefObject<HTMLElement | null>
    className?: string
    keepMounted?: boolean
    children?: ReactNode
  }>
  /** Mounts the popup in this element instead, such as a drawer kept inside a panel. */
  container?: RefObject<HTMLElement | null> | undefined
  /** With `container`: on the portal's element. */
  className?: string | undefined
  /** Only for a portal that takes it: a Select's passes it on to the element. */
  keepMounted?: boolean | undefined
  children: ReactNode
}

/** A popup's portal. The popup opens inside the innermost open modal `<dialog>` that holds its
 *  trigger, or else the fullscreen element, or else the popup it opened from, or else the body,
 *  so it shows above whatever the trigger sits in. */
export function PopupPortal({
  as: Portal,
  container,
  className,
  keepMounted,
  children,
}: PopupPortalProps) {
  const element = useRef<HTMLDivElement>(null)
  const found = usePopupContainer()
  return (
    <Portal
      ref={element}
      container={container ?? found}
      {...(keepMounted !== undefined && { keepMounted })}
      {...(container ? className !== undefined && { className } : { className: portalClassName })}
    >
      <EnclosingPortal value={element}>{children}</EnclosingPortal>
    </Portal>
  )
}
