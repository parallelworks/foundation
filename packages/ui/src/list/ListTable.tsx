import {
  createContext,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useContext,
} from 'react'
import { AppLink } from '../components/AppLink'
import { Checkbox } from '../components/Checkbox'
import { positionKeys } from '../components/keys'
import { useStrings } from '../components/Provider'
import { LoadingRegion, Skeleton } from '../components/Skeleton'
import { CellPlacementContext, Table } from '../components/Table'
import { CLIPPED_TEXT, Tooltip } from '../components/Tooltip'
import { cx } from '../cx'
import { ErrorIcon } from '../icons'
import { safeUrl } from '../safeUrl'

// A narrow or touch screen has no room or no hover for the tooltip, so a long name wraps there.
const NAME_TEXT =
  'font-medium text-[13px] leading-tight text-(--theme-app) truncate wrap-anywhere max-sm:whitespace-normal pointer-coarse:whitespace-normal'
const SUBTITLE_TEXT = 'text-xs leading-tight text-(--theme-muted-text-color) truncate'
// A longer note under the name, such as why a run failed: it wraps inside the name's column, as
// the cell otherwise keeps to one line, for two lines at most, and shows whole in a tooltip.
const DESCRIPTION_TEXT =
  'mt-0.5 line-clamp-2 whitespace-normal text-xs leading-tight [overflow-wrap:anywhere]'
const DESCRIPTION_TONE = {
  muted: 'text-(--theme-muted-text-color)',
  error: 'text-(--theme-error-text)',
} as const

/** Marks a header cell of a list whose column headers are off; see `listTableProps`. */
export const HEADERS_OFF = 'list-headers-off'

/** table-auto; the name column has a min-width floor so it can't be crushed.
 *  The header row sticks as the rows scroll, so the list's scrolling box
 *  (`ListPage`'s body) scrolls it sideways too. */
export const listTableProps = {
  borderless: true,
  stickyHeader: true,
  panel: false,
  rounded: false,
  // Opaque, as the rows scroll under it. Collapsed while `ListColumns` says
  // the view's headers are off: the row still sizes the columns.
  theadClassName:
    'bg-(--theme-app-bg) text-(--theme-muted-text-color) has-[.list-headers-off]:collapse',
  tbodyClassName: 'divide-y border-b border-(--theme-border) divide-(--theme-border)',
  className:
    'table-auto w-full [&_td:first-child]:pl-4 [&_th:first-child]:pl-4 [&_td:last-child]:pr-4 [&_th:last-child]:pr-4',
} as const

/** Widths come only from the header row, so a windowed body cannot shift the
 *  columns as different content scrolls into view. The windowed table scrolls
 *  in its own box, so its header doesn't stick. */
export const listTableFixedProps = {
  ...listTableProps,
  stickyHeader: false,
  className: listTableProps.className.replace('table-auto', 'table-fixed'),
} as const

/** True inside a `ListRow` whose name is the row's link: the row opens it,
 *  as no selection claims plain clicks. */
export const StretchRowLinkContext = createContext(false)

/** Marks a row's own link, the one the row opens, and draws its focus ring
 *  around the row (the row's `<tr>` is its containing block). The link takes
 *  only the clicks on itself: covering the row, it would take a press dragged
 *  over the row's text as dragging the link, and letting go as a click on it,
 *  so the text couldn't be selected. The row opens on the rest of its clicks
 *  (see `ListRow`). A `NameCell` with an `href` does this itself; a row whose
 *  link is elsewhere, such as a run's number before its workflow's name, gives
 *  its own link this class and `data-row-link`. */
export const STRETCHED_LINK =
  "after:pointer-events-none after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-(--theme-focus)"

/** The row a `STRETCHED_LINK` draws its focus ring around. */
export const STRETCHED_LINK_ROW = 'relative'

// Where a press on a row belongs to a control of its own, such as its link or its checkbox, which
// is a `role="checkbox"` span rather than an input.
const ROW_CONTROL = 'a,button,input,label,[role=checkbox]'

/** True for a press on the row itself: not on one of its own controls, and not in what it opened
 *  in a portal, such as a drawer, which passes its events up to the row through React though it
 *  isn't in the row. */
export function pressesRow(e: ReactMouseEvent): boolean {
  return e.currentTarget.contains(e.target as Node) && !(e.target as Element).closest(ROW_CONTROL)
}

/** True when a click on `row` ends selecting text in it, such as a name or an ID to copy: a press
 *  dragged over text and let go is a click, but it asks for the text, not for the row to open. */
export function endsTextSelection(row: Element): boolean {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.toString() === '') {
    return false
  }
  const { anchorNode, focusNode } = selection
  return (!!anchorNode && row.contains(anchorNode)) || (!!focusNode && row.contains(focusNode))
}

/** Opens a row's link in a new tab for a click that asks for one, as the link itself would: a
 *  middle click, or one with Cmd, Ctrl or Shift held. */
export function openRowInNewTab(e: ReactMouseEvent, href: string) {
  const asks = e.button === 1 || (e.button === 0 && (e.metaKey || e.ctrlKey || e.shiftKey))
  const url = asks ? safeUrl(href) : undefined
  if (url) {
    window.open(url, '_blank', 'noopener')
  }
}

/** A row's mouse handlers beside its click handler: a middle click anywhere on the row opens
 *  `href` in a new tab, as on its link. */
export function rowPressProps(href: string | null | undefined, clickable = true) {
  return {
    onMouseDown: (e: ReactMouseEvent) => {
      // On a row that opens on a click, Shift would extend a text selection from the last click,
      // so the click would end selecting rather than reach the row; and the middle button would
      // start the browser's autoscroll rather than open the row.
      if (
        pressesRow(e) &&
        ((clickable && e.button === 0 && e.shiftKey) || (href && e.button === 1))
      ) {
        e.preventDefault()
      }
    },
    onAuxClick: (e: ReactMouseEvent) => {
      if (href && e.button === 1 && pressesRow(e)) {
        openRowInNewTab(e, href)
      }
    },
  }
}

const clippedText = (anchor: HTMLElement) => anchor.querySelector('[data-clipped-text]')

export function NameCell({
  icon,
  iconTile = false,
  name,
  subtitle,
  description,
  descriptionTone = 'muted',
  href,
  badge,
  title,
  children,
}: {
  icon: ReactNode
  /** Sets the icon in a small bordered tile, so rows whose icons differ in
   *  weight, such as kinds of token or runner, still line up. The 28px tile
   *  sits beside a name and its subtitle; a row with no subtitle keeps its
   *  icon bare, centered where the tile would be, so a one-line row stays
   *  as short as its text and its name still lines up with tiled rows. */
  iconTile?: boolean | undefined
  /** The name, or the host's own element for it, such as a link that opens the row's item in
   *  a new tab: where it is wider than its column it wraps on a narrow or touch screen, and
   *  elsewhere is cut off with an ellipsis. A name given as text shows whole in a tooltip, on
   *  hover or on the link's keyboard focus. */
  name: ReactNode
  /** A second line under the name, cut off with an ellipsis. One that holds links of its own
   *  needs `href={null}`, as a link can't hold another. */
  subtitle?: ReactNode
  /** A longer note under the subtitle, such as why a session failed. It wraps inside the name's
   *  column for two lines at most, then ends in an ellipsis and shows whole in a tooltip, so it
   *  never runs past the row on a phone. It sits outside the name's link. */
  description?: string | undefined
  /** `error` for a note that says what went wrong. */
  descriptionTone?: 'muted' | 'error' | undefined
  /** The name's link. Inside a `ListRow` with an `href`, it is the row's
   *  link, which a click on the rest of the row opens too, so give both the
   *  same URL. */
  href: string | null
  badge?: ReactNode
  title?: string | undefined
  /** More under the name, outside its link: where a stacked column shows on a
   * narrow container (see `ColumnDef.stack`). */
  children?: ReactNode
}) {
  const stretch = useContext(StretchRowLinkContext)
  // What a row stacks under its first cell goes under the name, past the icon, with `children`.
  const placed = useContext(CellPlacementContext)
  const under = placed?.after
  const hasIcon = icon !== null && icon !== undefined && icon !== false
  // The cell is a grid of the icon's column and the name's, so what stacks
  // under the name lines up with it past an icon of any width.
  const columns = hasIcon ? 'col-span-2 grid grid-cols-subgrid items-center' : 'flex items-center'
  const isText = typeof name === 'string' || typeof name === 'number'
  const inner = (
    <>
      {hasIcon &&
        (iconTile && subtitle ? (
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-(--theme-border) text-(--theme-muted-text-color) [&>svg]:size-3.5">
            {icon}
          </span>
        ) : iconTile ? (
          <span className="flex w-7 shrink-0 items-center justify-center text-(--theme-muted-text-color) [&>svg]:size-3.5">
            {icon}
          </span>
        ) : (
          icon
        ))}
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-x-1.5 gap-y-1 max-sm:flex-wrap pointer-coarse:flex-wrap">
          <div
            className={cx(
              NAME_TEXT,
              // The row's link takes the row's hover too, as a click anywhere on the row opens it.
              href &&
                (stretch
                  ? 'group-hover:text-(--theme-link)'
                  : 'group-hover/namecell:text-(--theme-link)'),
            )}
            // The tooltip says it already.
            title={isText && title === String(name) ? undefined : title}
            {...CLIPPED_TEXT}
          >
            {name}
          </div>
          {badge && <div className="flex shrink-0 items-center gap-1.5">{badge}</div>}
        </div>
        {subtitle && (
          // Marks a two-line name, which a row's selection checkbox centers on (see ListRow).
          <div className={SUBTITLE_TEXT} data-name-subtitle>
            {subtitle}
          </div>
        )}
      </div>
    </>
  )
  const main = href ? (
    <AppLink
      href={href}
      data-row-link={stretch || undefined}
      className={cx('group/namecell min-w-0 cursor-pointer', columns, stretch && STRETCHED_LINK)}
    >
      {inner}
    </AppLink>
  ) : (
    <div className={cx('min-w-0', columns)}>{inner}</div>
  )
  const cell = (
    <Table.Item className="py-2.5">
      <div
        className={cx(
          'grid min-w-0',
          hasIcon ? 'grid-cols-[auto_minmax(0,1fr)] gap-x-2.5' : 'grid-cols-[minmax(0,1fr)]',
        )}
      >
        {isText ? (
          <Tooltip content={name} overflowOnly positionAgainst={clippedText}>
            {main}
          </Tooltip>
        ) : (
          main
        )}
        {(!!description || !!children || !!under) && (
          <div className={hasIcon ? 'col-start-2 min-w-0' : 'min-w-0'}>
            {description && (
              <Tooltip content={description} overflowOnly>
                <p className={cx(DESCRIPTION_TEXT, DESCRIPTION_TONE[descriptionTone])}>
                  {description}
                </p>
              </Tooltip>
            )}
            {children}
            {under}
          </div>
        )}
      </div>
    </Table.Item>
  )
  // The cell keeps the column's classes; what follows its own is shown here instead.
  return placed?.after ? (
    <CellPlacementContext value={{ ...placed, after: undefined }}>{cell}</CellPlacementContext>
  ) : (
    cell
  )
}

/** A row's column text: muted 13px, or monospace for an ID, a path or a
 *  hash. The style sits on the text rather than the cell, so it carries over
 *  when a narrow list stacks the column under the name. Text wider than its
 *  column is cut off with an ellipsis, and shows whole in a tooltip. */
export function ListCellText({
  mono = false,
  className,
  children,
}: {
  mono?: boolean | undefined
  className?: string | undefined
  children: ReactNode
}) {
  const text = (
    <span
      className={cx(
        'block min-w-0 truncate text-(--theme-muted-text-color)',
        mono ? 'font-mono text-xs' : 'text-[13px]',
        className,
      )}
    >
      {children}
    </span>
  )
  return typeof children === 'string' || typeof children === 'number' ? (
    <Tooltip content={children} overflowOnly>
      {text}
    </Tooltip>
  ) : (
    text
  )
}

/** Says a list couldn't load. It never shows the error's own text, which is
 *  the server's words, in its language and not written for the reader. */
export function ListError({
  noun,
  message,
}: {
  /** What failed. It is not shown: pass `message` to say what went wrong. */
  error?: unknown
  /** What failed to load, as the heading names it: "Couldn't load clusters". */
  noun?: string | undefined
  /** What went wrong, in the reader's words, such as the host's own text for the error.
   *  Defaults to a generic line from the strings. */
  message?: ReactNode
}) {
  const { list: t } = useStrings()
  return (
    <div role="alert" className="flex flex-col items-center justify-center gap-3 py-20 text-center">
      <ErrorIcon aria-hidden="true" className="h-10 w-10 text-(--theme-error)" />
      <div className="space-y-1">
        <p className="text-sm font-medium text-(--theme-app)">{t.couldNotLoad(noun ?? t.data)}</p>
        <p className="max-w-md text-xs text-(--theme-muted-text-color)">
          {message ?? t.couldNotLoadHint}
        </p>
      </div>
    </div>
  )
}

export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <LoadingRegion className="divide-y border-b border-(--theme-border) divide-(--theme-border)">
      {positionKeys(rows, 'skeleton').map((key) => (
        <div key={key} className="flex items-center gap-3 px-4 py-2.5">
          <Skeleton width={20} height={20} />
          <div className="space-y-1.5">
            <Skeleton width={160} height={12} />
            <Skeleton width={96} height={10} />
          </div>
          <Skeleton width={80} height={12} className="ml-auto" />
        </div>
      ))}
    </LoadingRegion>
  )
}

/** Prevents the name column from being crushed under table-auto layout during horizontal
 *  overflow. In a list under 400px wide, the floor is half the list instead. */
export const NAME_MIN_WIDTH_PX = 200

/** Trailing cell geometry: icon-button size + gap + padding, sized to fit exactly its pinned buttons. */
const ACTION_BUTTON_PX = 24
const ACTION_GAP_PX = 2
const ACTIONS_CELL_PAD_PX = 28

/** Width the trailing actions column reserves for `count` always-visible
 * buttons plus the hover `⋯` trigger. */
/** The lane of a row whose only action is a `⋯` shown on hover. With a mouse
 *  it is just wide enough for the `⋯` and the edge's 16px, so the last column
 *  ends where the lane begins and long text there is cut off before the
 *  button rather than running under it. On a touch screen, where the `⋯`
 *  always shows, the lane keeps its full width. */
export const FLOATING_ACTIONS_LANE =
  'pointer-fine:w-10! pointer-fine:min-w-10! pointer-fine:pl-0! pointer-fine:pr-1!'

export function actionsColumnWidth(count: number): number {
  const buttons = count + 1
  return buttons * ACTION_BUTTON_PX + (buttons - 1) * ACTION_GAP_PX + ACTIONS_CELL_PAD_PX
}

/** Shared leading selection checkbox for multi-select rows: stops the row-click
 * and suppresses shift-click text selection. Wrap in <Table.Item> for `leading`. */
export function RowSelectCheckbox({
  checked,
  label,
  onToggle,
}: {
  checked: boolean
  label: string
  /** Gets the press, a click or a key, so a host can extend a range on Shift. */
  onToggle: (event: Event) => void
}) {
  return (
    <Checkbox
      aria-label={label}
      checked={checked}
      data-row-select
      onCheckedChange={(_, details) => onToggle(details.event)}
      // The row opens on a click; ticking its box mustn't.
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        if (e.shiftKey) {
          e.preventDefault()
        }
      }}
    />
  )
}

/** The selection column's header: a checkbox that ticks every row, mixed while
 *  only some are. `onToggle` selects them all, or clears them once all are. */
export function ListSelectAllHeader({
  selected,
  total,
  onToggle,
}: {
  /** How many rows are selected. */
  selected: number
  /** How many rows there are to select. */
  total: number
  onToggle: () => void
}) {
  const t = useStrings().list
  const all = total > 0 && selected >= total
  return (
    // On a narrow list, as in a row's selection cell, the box keeps only the name's own 10px from
    // what follows it, so the sort line under the header starts where the rows' names do. Its
    // column is the row's 16px inset and the box, which a table of fixed layout takes as given.
    <Table.Header
      caps={false}
      className="w-10 @max-[36rem]:w-8 @max-[36rem]:pr-0 @max-[36rem]:[&+th]:pl-2.5"
    >
      <Checkbox
        aria-label={t.selectAll}
        checked={all}
        indeterminate={selected > 0 && !all}
        disabled={total === 0}
        onCheckedChange={() => onToggle()}
      />
    </Table.Header>
  )
}
// Hoisted into <thead> (see Table getHeaders).
ListSelectAllHeader.isTableHeader = true

/** Sizes to fit pinned buttons + ⋯; below ~44rem only ⋯ remains. Pass a view's
 * chrome (structurally: showActions + actionsWidth) or actionCount. */
export function ListActionsHeader({
  view,
  actionCount = 0,
  className,
}: {
  view?: {
    showActions: boolean
    actionsWidth: number
    alwaysShowActions?: boolean
    lastColumnLocked?: boolean | undefined
    reservesActionLane?: boolean | undefined
  }
  actionCount?: number
  className?: string
}) {
  const { common } = useStrings()
  // No actions shown → no header (ListRow drops its matching cell too).
  if (view && !view.showActions) {
    return null
  }
  const width = view ? view.actionsWidth : actionsColumnWidth(actionCount)
  const floating =
    !!view &&
    !view.alwaysShowActions &&
    !(view.reservesActionLane ?? view.lastColumnLocked) &&
    view.actionsWidth === actionsColumnWidth(0)
  return (
    <Table.Header
      caps={false}
      style={{ width, minWidth: width }}
      className={cx(
        // Below 44rem, where ListRow folds pinned buttons into ⋯, only ⋯ needs room.
        'relative py-2 text-right @max-[44rem]:w-[52px]! @max-[44rem]:min-w-[52px]!',
        floating && FLOATING_ACTIONS_LANE,
        className,
      )}
    >
      <span className="sr-only">{common.actions}</span>
    </Table.Header>
  )
}
// Hoisted into <thead> (see Table getHeaders).
ListActionsHeader.isTableHeader = true
