import { Menu } from '@base-ui/react/menu'
import { Toggle } from '@base-ui/react/toggle'
import type { ReactNode } from 'react'
import { IconButton } from '../components/IconButton'
import { InfoTip } from '../components/InfoTip'
import { MenuPopup, MenuRadioItem, MenuSeparator } from '../components/Menu'
import { Popover } from '../components/Popover'
import { useStrings } from '../components/Provider'
import { SegmentedControl } from '../components/SegmentedControl'
import { Select } from '../components/Select'
import { Switch } from '../components/Switch'
import { Tooltip } from '../components/Tooltip'
import { cx } from '../cx'
import {
  ChevronDownIcon,
  ChevronUpIcon,
  DisplayIcon,
  FilterIcon,
  SortDownIcon,
  SortUpIcon,
} from '../icons'
import { AddFilterMenu } from './ListFilterBar'
import { DEFAULT_ORDER, isLocked, type ListView } from './listView'
import type { ListFilters } from './useListFilters'

/** A toggle pill, for the Display panel's column and pinned-action pickers. */
const pillClassName =
  'whitespace-nowrap rounded-full border border-(--theme-border) px-2.5 py-1 text-[12px] text-(--theme-muted-text-color) transition-colors hover:bg-(--theme-muted-panel-bg) hover:text-(--theme-app) data-pressed:border-transparent data-pressed:bg-(--theme-muted-panel-bg) data-pressed:text-(--theme-app)'

const SECTION_LABEL =
  'mb-2 text-[11px] font-medium uppercase tracking-wide text-(--theme-muted-text-color)'

/** One way to lay a list out, such as rows, a board or a timeline. */
export interface ListLayoutOption {
  value: string
  label: string
  icon: ReactNode
}

/** The layouts a list can switch between, which lead its Display panel. */
export interface ListLayoutChoice {
  options: ListLayoutOption[]
  value: string
  onValueChange: (value: string) => void
}

export function ListDisplayMenu<T>({
  view,
  label,
  layout,
}: {
  view: ListView<T>
  label?: string
  layout?: ListLayoutChoice | undefined
}) {
  const { common, list: t } = useStrings()
  const toggleable = view.columns.filter((c) => !isLocked(c))
  const hasGrouping = view.groupBys.length > 0
  // Collapsible groups the list shows now, which it can fold or open all at once.
  const hasGroups = view.groupKeys.length > 0
  const orderDirLabel = view.orderDir === 'asc' ? t.ascending : t.descending
  return (
    <Popover
      aria-label={label ?? t.displayOptions}
      align="end"
      className="w-72"
      trigger={
        <IconButton variant="outline" icon={<DisplayIcon />} label={label ?? t.displayOptions} />
      }
    >
      {layout && layout.options.length > 1 && (
        <div className="mb-3 border-b border-(--theme-border) pb-3">
          <SegmentedControl
            label={t.layout}
            fill
            options={layout.options}
            value={layout.value}
            onValueChange={layout.onValueChange}
          />
        </div>
      )}
      {hasGrouping && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-[13px] text-(--theme-app)">{t.grouping}</span>
          <OptionSelect
            label={t.grouping}
            options={view.groupBys}
            value={view.groupBy}
            onSelect={view.setGroupBy}
          />
        </div>
      )}
      {hasGroups && (
        <div className={cx('flex items-center justify-between gap-3', hasGrouping && 'mt-2.5')}>
          <span className="text-[13px] text-(--theme-app)">{t.groups}</span>
          <button
            type="button"
            onClick={view.allGroupsCollapsed ? view.expandAllGroups : view.collapseAllGroups}
            className="rounded-md border border-(--theme-border) px-2 py-1 text-[12px] text-(--theme-app) hover:bg-(--theme-muted-panel-bg)"
          >
            {view.allGroupsCollapsed ? common.expandAll : common.collapseAll}
          </button>
        </div>
      )}
      {view.orderBys.length > 0 && (
        <div
          className={cx(
            'flex items-center justify-between gap-3',
            (hasGrouping || hasGroups) && 'mt-2.5',
          )}
        >
          <span className="text-[13px] text-(--theme-app)">{t.ordering}</span>
          <div className="flex items-center gap-1">
            <Tooltip content={orderDirLabel}>
              <button
                type="button"
                onClick={view.toggleOrderDir}
                aria-label={orderDirLabel}
                className="flex h-7 w-7 items-center justify-center rounded-md border border-(--theme-border) text-(--theme-muted-text-color) hover:bg-(--theme-muted-panel-bg) hover:text-(--theme-app)"
              >
                {view.orderDir === 'asc' ? (
                  <ChevronUpIcon className="h-3 w-3" />
                ) : (
                  <ChevronDownIcon className="h-3 w-3" />
                )}
              </button>
            </Tooltip>
            <OptionSelect
              label={t.ordering}
              options={view.orderBys}
              value={view.orderBy}
              onSelect={view.setOrderBy}
            />
          </div>
        </div>
      )}
      <div
        className={cx(
          'flex items-center justify-between gap-3',
          (hasGrouping || hasGroups || view.orderBys.length > 0) && 'mt-2.5',
        )}
      >
        <span className="text-[13px] text-(--theme-app)">{t.columnHeaders}</span>
        <Switch
          size="sm"
          checked={view.showColumnHeaders}
          onCheckedChange={view.toggleColumnHeaders}
          aria-label={t.showColumnHeaders}
        />
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-3">
        <span className="text-[13px] text-(--theme-app)">{t.showActions}</span>
        <Switch
          size="sm"
          checked={view.showActions}
          onCheckedChange={view.toggleShowActions}
          aria-label={t.showRowActions}
        />
      </div>
      {view.showActions && (
        <div className="mt-2.5 flex items-center justify-between gap-3 pl-3">
          <span className="text-[13px] text-(--theme-muted-text-color)">{t.alwaysShowActions}</span>
          <Switch
            size="sm"
            checked={view.alwaysShowActions}
            onCheckedChange={view.toggleAlwaysShowActions}
            aria-label={t.alwaysShowRowActions}
          />
        </div>
      )}
      {view.switches.map((s) => (
        <div key={s.key} className="mt-2.5 flex items-center justify-between gap-3">
          <span className="text-[13px] text-(--theme-app)">{s.label}</span>
          <Switch
            size="sm"
            checked={view.isSwitchOn(s.key)}
            onCheckedChange={() => view.toggleSwitch(s.key)}
            aria-label={s.label}
          />
        </div>
      ))}
      {toggleable.length > 0 && (
        <div className="mt-3 border-t border-(--theme-border) pt-3">
          <div className={SECTION_LABEL}>{t.displayProperties}</div>
          <div className="flex flex-wrap gap-1.5">
            {toggleable.map((c) => (
              <Toggle
                key={c.key}
                pressed={view.isVisible(c.key)}
                onPressedChange={() => view.toggleColumn(c.key)}
                className={pillClassName}
              >
                {c.label}
              </Toggle>
            ))}
          </div>
        </div>
      )}
      {view.showActions && view.actions.length > 0 && (
        <div className="mt-3 border-t border-(--theme-border) pt-3">
          <div className={cx(SECTION_LABEL, 'flex items-center gap-1')}>
            {t.pinnedActions}
            <InfoTip text={t.pinnedActionsHelp} />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {view.actions.map((a) => (
              <Toggle
                key={a.key}
                pressed={view.isPinned(a.key)}
                onPressedChange={() => view.togglePinned(a.key)}
                className={pillClassName}
              >
                {a.label}
              </Toggle>
            ))}
          </div>
        </div>
      )}
      {!view.isDisplayDefault && (
        <div className="mt-3 border-t border-(--theme-border) pt-2">
          <button type="button" onClick={view.resetDisplay} className="link text-[12px]">
            {common.reset}
          </button>
        </div>
      )}
    </Popover>
  )
}

/** The phone's sort control, in the name column's header where the other columns' headers have
 *  given way: it says what the list is sorted by and which way, and changes both, as Display
 *  options' Ordering does, from the same state. */
export function ListSortMenu<T>({ view, className }: { view: ListView<T>; className?: string }) {
  const t = useStrings().list
  const current = view.orderBys.find((o) => o.value === view.orderBy) ?? view.orderBys[0]
  if (!current) {
    return null
  }
  const ascending = view.orderDir === 'asc'
  const DirIcon = ascending ? SortUpIcon : SortDownIcon
  // The default order reads as a phrase of its own; any other is named as its column is.
  const sortedBy = (direction?: 'ascending' | 'descending') =>
    current.value === DEFAULT_ORDER
      ? t.sortedByDefault(direction)
      : t.sortedBy(current.label, direction)
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={sortedBy(ascending ? 'ascending' : 'descending')}
        className={cx(
          '-mx-1 -my-1 inline-flex max-w-full cursor-pointer items-center gap-1 rounded px-1 py-1 align-middle text-inherit hover:text-(--theme-app) focus-visible:outline-2 focus-visible:outline-(--theme-focus) data-popup-open:text-(--theme-app)',
          className,
        )}
      >
        <span className="truncate">{sortedBy()}</span>
        <DirIcon aria-hidden="true" className="size-3.5 shrink-0" />
      </Menu.Trigger>
      <MenuPopup label={t.ordering}>
        <Menu.RadioGroup value={current.value} onValueChange={(v: string) => view.setOrderBy(v)}>
          {view.orderBys.map((o) => (
            <MenuRadioItem key={o.value} value={o.value}>
              {o.label}
            </MenuRadioItem>
          ))}
        </Menu.RadioGroup>
        <MenuSeparator />
        <Menu.RadioGroup
          value={view.orderDir}
          onValueChange={(dir: string) => {
            if (dir !== view.orderDir) {
              view.toggleOrderDir()
            }
          }}
        >
          <MenuRadioItem value="asc">{t.ascending}</MenuRadioItem>
          <MenuRadioItem value="desc">{t.descending}</MenuRadioItem>
        </Menu.RadioGroup>
      </MenuPopup>
    </Menu.Root>
  )
}

/** Single-choice picker for the Display panel's grouping and ordering rows. */
function OptionSelect({
  label,
  options,
  value,
  onSelect,
}: {
  label: string
  options: { value: string; label: string }[]
  value: string
  onSelect: (value: string) => void
}) {
  const t = useStrings().list
  const current = options.find((o) => o.value === value)
  return (
    <Select
      aria-label={label}
      items={options}
      value={value}
      onValueChange={onSelect}
      trigger={
        <button
          type="button"
          className="flex items-center gap-1.5 rounded-md border border-(--theme-border) px-2 py-1 text-[12px] text-(--theme-app) hover:bg-(--theme-muted-panel-bg)"
        >
          {current?.label ?? t.none}
          <ChevronDownIcon className="h-2.5 w-2.5 opacity-60" />
        </button>
      }
    />
  )
}

/** The toolbar's Filter button, which F presses. Beside a chip row (`ListFilterBar`, which
 *  `ListPage` shows), it opens the Add filter menu with a value picker beside each field. On a page that
 *  lays out its own chip row, pass it as the bar's `end`, which centers it on the chips' first
 *  line however they wrap; set beside the bar in a row of the page's own, it sits above them. */
export function ListFilterMenu<T>({
  view,
  filters,
  label,
  searchableFields,
}: {
  view?: ListView<T> | undefined
  /** For a page whose filters come from `useListFilters` rather than a list view. */
  filters?: ListFilters | undefined
  label?: string
  /** Whether the field list has a search field. Default: more than eight fields. */
  searchableFields?: boolean | undefined
}) {
  const { filters: t } = useStrings()
  const state = filters ?? view?.filterState
  if (!state || state.fields.length === 0) {
    return null
  }
  const active = state.count > 0
  const button = (
    <IconButton
      variant="outline"
      icon={<FilterIcon />}
      label={label ?? t.filterButton(state.count)}
      dot={active}
      shortcut="f"
    />
  )
  return (
    <AddFilterMenu
      filters={state}
      trigger={button}
      align="end"
      searchableFields={searchableFields}
    />
  )
}
