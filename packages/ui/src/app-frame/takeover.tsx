import {
  createContext,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  startTransition,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import type { LinkTarget } from '../components/AppLink'
import type { OpenMenu } from '../components/ContextMenu'
import {
  SHARED_COLLAPSED_GROUPS_STORAGE_KEY,
  useCollapsedGroups,
} from '../components/collapsedGroups'
import type { MenuEntry } from '../components/MenuEntries'
import { Tooltip } from '../components/Tooltip'
import { cx } from '../cx'
import { AddIcon, ArrowLeftIcon, MoreIcon } from '../icons'
import { AppFrameNavGroup, AppFrameNavItem, useAppFrame } from './index'
import { NavigationScrollContext } from './navigationScroll'
import { type AppFrameNavigationPlacement, PlacementContext } from './placement'

interface Takeover {
  /** Where a page's list renders; null while the app's own navigation shows. */
  slot: HTMLElement | null
  showList: () => void
}

const TakeoverContext = createContext<Takeover>({ slot: null, showList: () => {} })

export interface AppFrameTakeoverState {
  /** A page's list has the navigation. */
  active: boolean
  /** In place of the app's navigation while active: the element the list renders into. */
  navigation: ReactNode
  /** Leaves the list for the app's navigation, staying on the page. */
  showNavigation: () => void
  /** Brings the list back after `showNavigation`, such as when the reader picks the page's own
   *  item in the app's navigation. */
  showList: () => void
  /** Give to `AppFrameTakeover`. */
  takeover: Takeover
}

/** A page's own list, such as its conversations, can take the place of the app's navigation
 *  rather than open a second drawer on a narrow screen or a second column on a wide one. The host
 *  owns the frame and the page owns the list, so the host holds this: it renders `navigation` in
 *  the frame while `active`, and wraps the frame in `AppFrameTakeover` so the page's
 *  `AppFrameListTakeover` or `AppFrameTakeoverContent` finds its place. `enabled` is the host's
 *  call, such as a page that has a list. */
export function useAppFrameTakeover(enabled: boolean): AppFrameTakeoverState {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [showingNavigation, setShowingNavigation] = useState(false)
  const active = enabled && !showingNavigation
  const showList = useCallback(() => setShowingNavigation(false), [])
  const showNavigation = useCallback(() => setShowingNavigation(true), [])
  const takeover = useMemo(
    () => ({ slot: active ? slot : null, showList }),
    [active, slot, showList],
  )
  return {
    active,
    navigation: <div ref={setSlot} className="space-y-1" />,
    showNavigation,
    showList,
    takeover,
  }
}

/** Renders a page's own content in place of the app's navigation while the page has it. While
 *  the app's navigation shows, or a phone's drawer is closed, the content stays mounted out of
 *  view, so it keeps what it holds, such as a search, and still hears its shortcuts. What it
 *  renders reads where it is from `useAppFrameNavigationPlacement`, as `ConversationSidebar`
 *  does to become the navigation's list rather than a column beside the page. */
export const AppFrameTakeoverContent: (props: { children: ReactNode }) => ReactNode =
  TakeoverContent

function TakeoverContent({
  children,
  onPlaced,
}: {
  children: ReactNode
  /** Told the content's element as it goes into the navigation, and null as it leaves. */
  onPlaced?: (container: HTMLElement | null) => void
}) {
  const { slot, showList } = use(TakeoverContext)
  const placed = useRef(onPlaced)
  placed.current = onPlaced
  const frame = useAppFrame()
  const scroll = use(NavigationScrollContext)
  const latest = useRef(frame)
  latest.current = frame
  // The content's own element, moved into the navigation while there is a place for it there.
  const [container] = useState(() => {
    if (typeof document === 'undefined') {
      return null
    }
    const element = document.createElement('div')
    element.className = 'space-y-1'
    return element
  })
  useLayoutEffect(() => {
    if (!container || !slot) {
      return
    }
    slot.appendChild(container)
    // The navigation put its scroll back as it opened, before this was in it to scroll.
    scroll.restore()
    placed.current?.(container)
    return () => {
      container.remove()
      placed.current?.(null)
    }
  }, [container, slot, scroll])

  // Leaving for the app's navigation is a detour: the drawer opens on the list again next time,
  // and the page shows its list again when the reader comes back to it.
  useEffect(() => {
    if (frame.isMobile && !frame.mobileOpen) {
      showList()
    }
  }, [frame.isMobile, frame.mobileOpen, showList])
  useEffect(() => () => showList(), [showList])

  const placement = useMemo<AppFrameNavigationPlacement>(
    () => ({
      collapsed: !frame.expanded,
      reveal: () => {
        showList()
        const now = latest.current
        if (now.isMobile ? !now.mobileOpen : !now.expanded) {
          now.toggle()
        }
      },
      closeNavigation: () => latest.current.closeNavigation(),
    }),
    [frame.expanded, showList],
  )

  return container
    ? createPortal(<PlacementContext value={placement}>{children}</PlacementContext>, container)
    : null
}

export function AppFrameTakeover({ value, children }: { value: Takeover; children: ReactNode }) {
  return <TakeoverContext value={value}>{children}</TakeoverContext>
}

/** Atop a list that has the navigation: back to the app's own, staying on the page. The rail
 *  shows its arrow alone, named by the label. */
export function AppFrameTakeoverBack({
  onBack,
  label = 'Main menu',
  className,
}: {
  onBack: () => void
  label?: string
  className?: string
}) {
  const { expanded } = useAppFrame()
  const button = (
    <button
      type="button"
      onClick={onBack}
      aria-label={expanded ? undefined : label}
      className={cx(
        'flex min-w-0 items-center gap-2 rounded-md py-1 text-(--theme-sidebar-text,var(--theme-muted-text-color)) transition-colors hover:bg-(--theme-sidebar-hover,var(--theme-hover))',
        expanded ? 'flex-1 px-1.5' : 'h-9 w-full justify-center',
        className,
      )}
    >
      <ArrowLeftIcon className="h-4 w-4 shrink-0" />
      {expanded && <span className="truncate text-sm font-medium">{label}</span>}
    </button>
  )
  return expanded ? (
    button
  ) : (
    <Tooltip content={label} side="right" delay={0}>
      {button}
    </Tooltip>
  )
}

export type AppFrameTakeoverRow = LinkTarget & {
  key: string
  label: string
  /** For a row that is not a link, such as in an app with no addresses. */
  onClick?: ((event: MouseEvent<HTMLElement>) => void) | undefined
  /** The same mark, time and second line the list's own row shows. */
  leading?: ReactNode
  time?: ReactNode
  detail?: ReactNode
  selected: boolean
  menuItems: MenuEntry[]
}

export interface AppFrameTakeoverGroup {
  /** Also what remembers the group folded, so keep it the same across renders and visits. */
  key: string
  label: string
  rows: AppFrameTakeoverRow[]
}

/** A page's list as the frame's navigation, rendered into the host's place for it while there
 *  is one. Each row carries its actions behind a button that is always shown, since a touch
 *  screen has no hover to reveal it. A group's heading folds its rows away, and the list
 *  remembers it folded; a folded group shows how many rows it holds. As it comes into the
 *  navigation, such as when the drawer it is in opens, it is where the reader left it, scrolled
 *  the least that shows the selected row, or the heading of the folded group that holds it. In a
 *  phone's drawer, a long list draws the rows through that place first and the rest once those
 *  show, or every row at once when that place is far enough down that one pass costs less. */
export function AppFrameListTakeover({
  header,
  newItem,
  top,
  groups,
  groupsStorageKey = SHARED_COLLAPSED_GROUPS_STORAGE_KEY,
  empty,
  openMenu,
  moreLabel = 'More actions',
  children,
}: {
  /** Above the new item, such as an `AppFrameNavSwitch` between this list and a sibling's. */
  header?: ReactNode
  /** Starts a new one, above the list. */
  newItem: LinkTarget & {
    label: string
    selected: boolean
    onClick?: ((event: MouseEvent<HTMLElement>) => void) | undefined
  }
  /** Under the new item, above the list: more `AppFrameNavItem`s, such as one that opens a
   *  search. */
  top?: ReactNode
  groups: AppFrameTakeoverGroup[]
  /** Where the groups the reader folded are remembered. Give the same one as the list this
   *  stands in for, such as a `ConversationSidebar`'s, so both fold the same groups. */
  groupsStorageKey?: string
  /** In place of the groups when there are none. */
  empty?: ReactNode
  openMenu: OpenMenu
  /** Names each row's menu button. */
  moreLabel?: string
  /** The list's menus and dialogs, rendered outside the navigation. */
  children?: ReactNode
}) {
  const collapsedGroups = useCollapsedGroups(groupsStorageKey)
  const total = groups.reduce((n, group) => n + group.rows.length, 0)
  const openRows = groups.reduce(
    (n, group) => (collapsedGroups.collapsed.has(group.key) ? n : n + group.rows.length),
    0,
  )
  let budget = useRowsToDraw(
    total,
    openRows,
    rowsThroughSelected(groups, collapsedGroups.collapsed),
  )

  const rowElementFor = useRowElements(moreLabel, openMenu)

  // Told rather than read from the takeover, which would draw the list again as it is placed.
  const scroll = use(NavigationScrollContext)
  const place = useRef({ container: null as HTMLElement | null, rows: 0, revealed: false })
  const revealOnce = useCallback(() => {
    const at = place.current
    if (!at.container || at.rows === 0 || at.revealed) {
      return
    }
    at.revealed = true
    scroll.reveal(at.container.querySelector(`[${SELECTED_PLACE}]`))
  }, [scroll])
  const onPlaced = useCallback(
    (container: HTMLElement | null) => {
      place.current.container = container
      place.current.revealed = false
      revealOnce()
    },
    [revealOnce],
  )
  useLayoutEffect(() => {
    place.current.rows = total
    revealOnce()
  })

  const { label: newLabel, selected: newSelected, onClick: onNew, ...newTarget } = newItem
  return (
    <>
      <TakeoverContent onPlaced={onPlaced}>
        {header}
        <div className="space-y-1">
          <AppFrameNavItem
            {...newTarget}
            {...(onNew ? { onClick: onNew } : {})}
            icon={<AddIcon />}
            label={newLabel}
            selected={newSelected}
          />
          {top}
        </div>
        {groups.length === 0 && empty}
        {groups.map((group) => {
          const open = !collapsedGroups.collapsed.has(group.key)
          const holdsSelected = group.rows.some((row) => row.selected)
          const rows = group.rows.slice(0, Math.max(0, budget))
          // A folded group draws none of its rows, so it leaves the first ones to the next.
          if (open) {
            budget -= rows.length
          }
          return (
            <AppFrameNavGroup
              key={group.key}
              label={group.label}
              open={open}
              onOpenChange={() => collapsedGroups.toggle(group.key)}
              count={group.rows.length}
              selected={holdsSelected}
              {...(holdsSelected && !open ? { [SELECTED_PLACE]: '' } : {})}
            >
              {rows.map(rowElementFor)}
            </AppFrameNavGroup>
          )
        })}
      </TakeoverContent>
      {children}
    </>
  )
}

// A row is at least this tall (`.pw-frame-nav-item`'s min-height), so this many rows cover a height.
const MIN_ROW_HEIGHT = 32

/** Once the rows a list's first pass would draw are this share of its open rows, it draws them
 *  all in one pass: a second pass costs a commit of its own, which on a phone outweighs the rows
 *  it leaves out from about a quarter of the list. */
export const ONE_PASS_SHARE = 0.2

// Marks what stands for the selected row as the list comes into view: the row, or the heading of
// the folded group that holds it.
const SELECTED_PLACE = 'data-pw-frame-selected-place'

/** How many rows the open groups draw up to the selected row's place, and the row itself when
 *  its group is open; none without one. */
function rowsThroughSelected(groups: AppFrameTakeoverGroup[], folded: ReadonlySet<string>) {
  let before = 0
  for (const group of groups) {
    const open = !folded.has(group.key)
    const at = group.rows.findIndex((row) => row.selected)
    if (at >= 0) {
      return before + (open ? at + 1 : 0)
    }
    if (open) {
      before += group.rows.length
    }
  }
  return 0
}

/** How many rows to draw. A list that has just got its rows, such as when the drawer it is in
 *  opens, draws those that reach past the bottom of the navigation where it opens scrolled, and
 *  through the selected row's place so that place is where it stays as it shows, then every row
 *  once those have shown, so the first ones show without waiting on the rest. */
function useRowsToDraw(total: number, openRows: number, throughSelected: number): number {
  const scroll = use(NavigationScrollContext)
  const [all, setAll] = useState(false)
  // Kept once drawn whole, so no row leaves the reader's view as the selection moves. A ref rather
  // than state: setting state as the list renders would render it again.
  const drewWhole = useRef(false)
  const first =
    typeof window === 'undefined'
      ? Number.POSITIVE_INFINITY
      : Math.max(throughSelected, Math.ceil((scroll.top() + window.innerHeight) / MIN_ROW_HEIGHT))
  const whole =
    total > 0 &&
    // Only a phone's drawer is opened and waited on, on hardware slow enough to feel the whole
    // list. Read rather than subscribed to, so the frame's changes don't draw the list again.
    (all || drewWhole.current || !scroll.inDrawer() || first >= openRows * ONE_PASS_SHARE)
  drewWhole.current = whole
  if (all && total === 0) {
    setAll(false)
  }
  useEffect(() => {
    if (whole || total === 0) {
      return
    }
    // After the frame that shows the first rows, in a render the reader's input can interrupt.
    let timer: ReturnType<typeof setTimeout> | undefined
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => startTransition(() => setAll(true)))
    })
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [whole, total])
  return whole ? Number.POSITIVE_INFINITY : first
}

/** Each row's element, given back as it was while its row, its menu's label and the menu opener
 *  are, so React leaves a row it drew alone as the rows after it arrive. */
function useRowElements(moreLabel: string, openMenu: OpenMenu) {
  const [made] = useState(
    () =>
      new WeakMap<
        AppFrameTakeoverRow,
        { moreLabel: string; openMenu: OpenMenu; element: ReactElement }
      >(),
  )
  return (row: AppFrameTakeoverRow) => {
    const was = made.get(row)
    if (was && was.moreLabel === moreLabel && was.openMenu === openMenu) {
      return was.element
    }
    const element = rowElement(row, moreLabel, openMenu)
    made.set(row, { moreLabel, openMenu, element })
    return element
  }
}

function rowElement(
  {
    key,
    label,
    leading,
    time,
    detail,
    selected,
    menuItems,
    onClick,
    ...target
  }: AppFrameTakeoverRow,
  moreLabel: string,
  openMenu: OpenMenu,
) {
  return (
    <AppFrameNavItem
      key={key}
      {...target}
      {...(onClick ? { onClick } : {})}
      icon={leading}
      label={label}
      badge={
        time && (
          // The row keeps room for its menu button, which a pointer only shows on hover: the time takes that room until then.
          <span className="inline-block [@media(hover:hover)]:-me-6 [@media(hover:hover)]:[.pw-frame-nav-row:focus-within_&]:invisible [@media(hover:hover)]:[.pw-frame-nav-row:hover_&]:invisible">
            {time}
          </span>
        )
      }
      detail={detail}
      selected={selected}
      {...(selected ? { [SELECTED_PLACE]: '' } : {})}
      action={
        <button
          type="button"
          aria-label={moreLabel}
          onClick={(event) => openMenu(event.currentTarget, menuItems)}
          className="rounded-md p-1.5 transition-colors hover:bg-(--theme-sidebar-hover,var(--theme-hover))"
        >
          <MoreIcon className="h-4 w-4" />
        </button>
      }
    />
  )
}
