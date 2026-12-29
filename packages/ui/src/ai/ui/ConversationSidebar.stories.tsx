import type { Meta, StoryObj } from '@storybook/react-vite'
import { type CSSProperties, useRef, useState } from 'react'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import {
  AppFrame,
  AppFrameNavItem,
  AppFrameNavSwitch,
  type AppFrameNavSwitchItem,
  AppFrameTakeover,
  AppFrameTakeoverBack,
  AppFrameTakeoverContent,
  AppFrameToggle,
  useAppFrameTakeover,
} from '../../app-frame/index'
import { AppLink } from '../../components/AppLink'
import { useContextMenu } from '../../components/ContextMenu'
import { Drawer } from '../../components/Drawer'
import { EmptyState } from '../../components/EmptyState'
import { HoverCard } from '../../components/HoverCard'
import { useShortcutFormat } from '../../components/Kbd'
import type { MenuEntry } from '../../components/MenuEntries'
import { RunStatusIcon } from '../../components/RunStatusIcon'
import { CountBadge, StatusDot } from '../../components/StatusBadge'
import { cx } from '../../cx'
import { FileTextIcon, InboxIcon, ListViewIcon, SettingsIcon } from '../../icons'
import { StoryViewport } from '../stories/harness'
import {
  ConversationSidebar,
  type ConversationSidebarGroup,
  DrawerStandIn,
  sidebarDrawerProps,
} from './ConversationSidebar'
import {
  SidebarRailItem,
  SidebarRow,
  SidebarRowBody,
  type SidebarRowShortcut,
  SidebarToggle,
  useRowDialogs,
  useSessionMenu,
} from './sidebar'

const meta: Meta = {
  title: 'Chat/Conversation sidebar',
  component: ConversationSidebar,
  parameters: { layout: 'fullscreen' },
}

export default meta

type State = 'waiting' | 'running' | 'idle'

interface Task {
  id: string
  title: string
  state: State
  age: string
  /** Where it runs, on the row's second line. */
  host?: string
}

const TASKS: Task[] = [
  { id: 't1', title: 'Approve the schema migration', state: 'waiting', age: '2m' },
  {
    id: 't2',
    title: 'Fix the flaky upload test',
    state: 'running',
    age: '4m',
    host: 'build-runner-2.local',
  },
  {
    id: 't3',
    title: 'Bump the build image and rerun every integration suite',
    state: 'running',
    age: '11m',
    host: 'build-runner-2.local',
  },
  { id: 't4', title: 'Write release notes', state: 'idle', age: '1h' },
  {
    id: 't5',
    title: 'Profile the slow report query on the staging replica',
    state: 'idle',
    age: '3d',
  },
]

const taskHref = (t: Task) => `/tasks/${t.id}?view=log#latest`

/** Running takes the run status ring rather than a dot, so a host that also marks rows at rest
 *  keeps the two apart by shape, which holds with reduced motion. */
function TaskMark({ state, size }: { state: Exclude<State, 'idle'>; size: 'row' | 'rail' }) {
  const row = size === 'row'
  return (
    <span
      className={cx(
        'flex items-center justify-center',
        row ? 'size-3 text-xs' : 'size-3.5 text-sm',
      )}
    >
      {state === 'running' ? (
        <RunStatusIcon status="running" label="" />
      ) : (
        <StatusDot variant="warning" size={row ? 6 : 10} />
      )}
    </span>
  )
}

function grouped(tasks: Task[]): ConversationSidebarGroup<Task>[] {
  return [
    {
      key: 'waiting',
      label: 'Needs you',
      tone: 'attention' as const,
      items: tasks.filter((t) => t.state === 'waiting'),
    },
    { key: 'running', label: 'Running', items: tasks.filter((t) => t.state === 'running') },
    { key: 'idle', label: 'Idle', items: tasks.filter((t) => t.state === 'idle') },
  ].filter((g) => g.items.length > 0)
}

/** A row's Rename and Delete, and Backspace or Delete on the row to delete it, opening on Delete
 *  so Enter answers. */
function useTaskActions(setTasks: (update: (tasks: Task[]) => Task[]) => void) {
  const sessionMenu = useSessionMenu()
  const { text } = useShortcutFormat()
  const { requestDelete, requestRename, dialogs } = useRowDialogs<Task>({
    strings: {
      deleteTitle: 'Delete task?',
      deleteBody: (t) => `“${t.title}” and its history are deleted for good.`,
      deleteAction: 'Delete',
      renameTitle: 'Rename task',
      renameLabel: 'Name',
      renamePlaceholder: 'Task name',
      renameAction: 'Rename',
    },
    nameOf: (t) => t.title,
    onDelete: (t) => {
      setTasks((all) => all.filter((other) => other.id !== t.id))
      return true
    },
    onRename: (t, title) => {
      setTasks((all) => all.map((other) => (other.id === t.id ? { ...other, title } : other)))
      return true
    },
  })
  return {
    dialogs,
    menuItems: (t: Task) => (row: HTMLLIElement) =>
      sessionMenu({
        rename: { onClick: () => requestRename(t) },
        remove: { onClick: () => requestDelete(t, row), shortcut: text('Backspace') },
      }),
    shortcuts: (t: Task): SidebarRowShortcut[] => [
      {
        keys: ['Backspace', 'Delete'],
        onPress: (row) => requestDelete(t, row, { initialFocus: 'confirm' }),
      },
    ],
  }
}

function TaskSidebar({
  tasks: initialTasks,
  startCollapsed,
  links = false,
  fill = false,
  keyboard = false,
  titleTooltip = true,
  loading = false,
  groupsStorageKey = 'storyTaskSidebarGroups',
  onToggle,
  viewport = true,
}: {
  tasks: Task[]
  startCollapsed: boolean
  /** The host is still fetching the tasks. */
  loading?: boolean
  /** False where the list fills somewhere the story already sized, such as a frame. */
  viewport?: boolean
  groupsStorageKey?: string
  fill?: boolean
  onToggle?: () => void
  /** Rows and rail items are links to their task, as a routed list's are. */
  links?: boolean
  /** Rows rename and delete from their menu, and delete from the keyboard. */
  keyboard?: boolean
  /** False where a card beside the row says the whole title. */
  titleTooltip?: boolean
}) {
  const [collapsed, setCollapsed] = useState(startCollapsed)
  const [tasks, setTasks] = useState(initialTasks)
  const [openId, setOpenId] = useState<string | undefined>('t2')
  const { openMenu, contextMenu } = useContextMenu()
  const actions = useTaskActions(setTasks)
  const open = tasks.find((t) => t.id === openId)
  const list = (
    <ConversationSidebar<Task>
      label="Tasks"
      collapsed={collapsed}
      fill={fill}
      onToggle={onToggle ?? (() => setCollapsed((c) => !c))}
      toggleLabels={{ open: 'Open sidebar', close: 'Close sidebar' }}
      resize={{
        storageKey: 'storyTaskSidebarWidth',
        label: 'Resize task list',
        hint: 'Drag to resize; double-click to reset',
      }}
      groups={grouped(tasks)}
      groupsStorageKey={groupsStorageKey}
      getKey={(t) => t.id}
      cycle={{ current: open, onSelect: (t) => setOpenId(t.id) }}
      loading={loading}
      placeholder={<EmptyState variant="bare" title="No tasks yet" />}
      renderRow={(t) => {
        const body = (
          <SidebarRowBody
            leading={t.state !== 'idle' && <TaskMark state={t.state} size="row" />}
            title={t.title}
            time={t.age}
            titleTooltip={titleTooltip}
            detail={t.host && <span className="truncate font-mono theme-muted-text">{t.host}</span>}
          />
        )
        return (
          <SidebarRow
            selected={t.id === openId}
            openMenu={openMenu}
            menuItems={keyboard ? actions.menuItems(t) : RENAME_ONLY}
            shortcuts={keyboard ? actions.shortcuts(t) : undefined}
          >
            {links ? (
              <AppLink
                href={taskHref(t)}
                onClick={() => setOpenId(t.id)}
                className="flex min-w-0 flex-1 py-1 text-left"
              >
                {body}
              </AppLink>
            ) : (
              <button
                type="button"
                onClick={() => setOpenId(t.id)}
                className="flex min-w-0 flex-1 py-1 text-left"
              >
                {body}
              </button>
            )}
          </SidebarRow>
        )
      }}
      rail={tasks.map(
        (t) =>
          t.state !== 'idle' && (
            <SidebarRailItem
              key={t.id}
              label={t.title}
              selected={t.id === openId}
              href={links ? taskHref(t) : undefined}
              onSelect={() => setOpenId(t.id)}
            >
              <TaskMark state={t.state} size="rail" />
            </SidebarRailItem>
          ),
      )}
    >
      {contextMenu}
      {keyboard && actions.dialogs}
    </ConversationSidebar>
  )
  return viewport ? <StoryViewport>{list}</StoryViewport> : list
}

const RENAME_ONLY: MenuEntry[] = [{ label: 'Rename', onClick: () => {} }]

export const Grouped: StoryObj<{ collapsed: boolean; fill: boolean; links: boolean }> = {
  args: { collapsed: false, fill: false, links: false },
  argTypes: {
    collapsed: { control: 'boolean' },
    links: {
      control: 'boolean',
      description: 'Rows and rail items link to their task (SidebarRailItem `href`)',
    },
    fill: {
      control: 'boolean',
      description: 'Take the container width, with no rail or drag handle (as in a drawer)',
    },
  },
  render: (args) => (
    <TaskSidebar
      key={String(args.collapsed)}
      tasks={TASKS}
      startCollapsed={args.collapsed}
      fill={args.fill}
      links={args.links}
    />
  ),
}

/** The collapsed rail of a routed list: each item is a link to its task, so it opens in a new
 *  tab and shows its URL on hover. */
export const RailLinks: StoryObj<{ collapsed: boolean; fill: boolean; links: boolean }> = {
  ...Grouped,
  args: { collapsed: true, fill: false, links: true },
  play: async ({ canvasElement }) => {
    const item = within(canvasElement).getByRole('link', { name: 'Fix the flaky upload test' })
    await expect(item).toHaveAttribute('href', '/tasks/t2?view=log#latest')
  },
}

/** A row reached from the keyboard rings its whole highlight, not the smaller box of its link. */
export const KeyboardFocus: StoryObj<{ collapsed: boolean; fill: boolean; links: boolean }> = {
  ...Grouped,
  args: { collapsed: false, fill: false, links: true },
  play: async ({ canvasElement }) => {
    const row = within(canvasElement).getByRole('link', { name: /Fix the flaky upload test/ })
    row.focus()
    await expect(row).toHaveFocus()
  },
}

/** ↑ and ↓ move between rows, across groups, and Home and End to either end. Backspace or Delete
 *  on a row asks to delete it, opening on Delete so Enter answers, and once the row is gone focus
 *  is on the row that took its place. The menu shows the key beside Delete. */
export const KeyboardActions: StoryObj<{ links: boolean }> = {
  args: { links: true },
  argTypes: { links: { control: 'boolean' } },
  render: (args) => (
    <TaskSidebar
      key={String(args.links)}
      tasks={TASKS}
      startCollapsed={false}
      links={args.links}
      keyboard
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    canvas.getByRole('link', { name: /Approve the schema migration/ }).focus()
    await userEvent.keyboard('{ArrowDown}')
    await expect(canvas.getByRole('link', { name: /Fix the flaky upload test/ })).toHaveFocus()
    await userEvent.keyboard('{Backspace}')
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete task?' })
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Delete' })).toHaveFocus(),
    )
  },
}

const FOLDED_GROUPS_KEY = 'storyTaskSidebarFoldedGroups'

/** A group's heading folds its rows away and brings them back, and the list remembers which
 *  groups are folded. A folded group shows how many rows it holds; an open one shows its chevron
 *  on hover. Idle starts folded here. */
export const FoldedGroups: StoryObj<{ folded: string[] }> = {
  args: { folded: ['idle'] },
  argTypes: {
    folded: {
      control: 'check',
      options: ['waiting', 'running', 'idle'],
      description: 'The groups the list remembers folded (`groupsStorageKey`)',
    },
  },
  render: (args) => {
    localStorage.setItem(FOLDED_GROUPS_KEY, JSON.stringify(args.folded))
    return (
      <TaskSidebar
        key={args.folded.join()}
        tasks={TASKS}
        startCollapsed={false}
        groupsStorageKey={FOLDED_GROUPS_KEY}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const idle = canvas.getByRole('button', { name: 'Idle' })
    await expect(idle).toHaveAttribute('aria-expanded', 'false')
    await expect(idle).toHaveTextContent('Idle2')
    await expect(canvas.queryByText('Write release notes')).toBeNull()
    const running = canvas.getByRole('button', { name: 'Running' })
    await userEvent.click(running)
    await expect(running).toHaveAttribute('aria-expanded', 'false')
    await expect(canvas.queryByText('Fix the flaky upload test')).toBeNull()
    await userEvent.click(running)
    await expect(canvas.getByText('Fix the flaky upload test')).toBeVisible()
  },
}

/** One card for the whole list, opened beside whichever row the pointer rests on. */
function RowCardsExample({ titleTooltip }: { titleTooltip: boolean }) {
  const [row, setRow] = useState<Element | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const later = (next: Element | null, ms: number) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setRow(next), ms)
  }
  const task = TASKS.find((t) => row?.textContent?.includes(t.title))
  return (
    <div
      className="contents"
      onPointerOver={(e) => {
        const at = (e.target as Element).closest('[data-sidebar-row]')
        if (at) {
          later(at, row ? 0 : 300)
        }
      }}
      onPointerOut={() => later(null, 200)}
    >
      <TaskSidebar tasks={TASKS} startCollapsed={false} links titleTooltip={titleTooltip} />
      <HoverCard
        at={row}
        open={row !== null}
        side="right"
        onOpenChange={(open) => !open && later(null, 0)}
        onPointerLeave={() => later(null, 200)}
        card={
          // Over, not enter: a row's menu button can change under a pointer leaving it, and
          // React then misses the enter.
          <div className="w-72 p-3 text-sm" onPointerOver={() => clearTimeout(timer.current)}>
            <p className="m-0 font-semibold">{task?.title}</p>
            <p className="m-0 mt-1 theme-muted-text">{task?.host ?? 'Not running'}</p>
          </div>
        }
      />
    </div>
  )
}

/** Rows that open a `HoverCard` of the host's beside them, with the whole title in it, so their
 *  own title tooltip is off (`titleTooltip`). */
export const RowCards: StoryObj<{ titleTooltip: boolean }> = {
  args: { titleTooltip: false },
  argTypes: {
    titleTooltip: {
      control: 'boolean',
      description: 'A clipped title also shows whole in a tooltip (SidebarRowBody `titleTooltip`)',
    },
  },
  render: (args) => <RowCardsExample {...args} />,
  play: async ({ canvasElement }) => {
    await userEvent.hover(within(canvasElement).getByText(/^Bump the build image/))
    await waitFor(() => expect(screen.getAllByText(/^Bump the build image/)).toHaveLength(2))
  },
}

type InDrawerStoryArgs = { open: boolean }

function InDrawerExample(args: InDrawerStoryArgs) {
  const [open, setOpen] = useState(args.open)
  return (
    <div
      style={{ position: 'relative', overflow: 'hidden', width: 390, height: '100dvh' }}
      className="bg-(--theme-panel-bg)"
    >
      <div className="p-2">
        <SidebarToggle
          collapsed={!open}
          onToggle={() => setOpen(!open)}
          openLabel="Open sidebar"
          closeLabel="Close sidebar"
        />
      </div>
      <Drawer {...sidebarDrawerProps} open={open} onClose={() => setOpen(false)} aria-label="Tasks">
        <TaskSidebar tasks={TASKS} startCollapsed={false} fill onToggle={() => setOpen(false)} />
      </Drawer>
    </div>
  )
}

// A host composing its own list puts it in a Drawer with sidebarDrawerProps on a
// narrow screen: the drawer covers its positioned container, a tap outside,
// Escape or a swipe to the left closes it, and the list fills it.
export const InDrawer: StoryObj<InDrawerStoryArgs> = {
  args: { open: true },
  render: (args) => <InDrawerExample {...args} key={String(args.open)} />,
}

/** A list's drawer opened before its code has downloaded, which only a narrow layout loads. */
export const DrawerLoading: StoryObj = {
  render: () => <DrawerStandIn label="Tasks" onClose={() => console.info('[close]')} />,
}

/** A list's drawer whose code failed to download: it says so, with Retry. */
export const DrawerFailed: StoryObj = {
  render: () => (
    <DrawerStandIn
      label="Tasks"
      onClose={() => console.info('[close]')}
      onRetry={() => console.info('[retry]')}
    />
  ),
}

export const Rail: StoryObj = {
  render: () => <TaskSidebar tasks={TASKS} startCollapsed />,
}

export const Empty: StoryObj = {
  render: () => <TaskSidebar tasks={[]} startCollapsed={false} />,
}

type InNavigationArgs = { collapsed: boolean; switcher: boolean }

const NAV_SWITCH_ITEMS: AppFrameNavSwitchItem[] = [
  {
    href: '/tasks',
    label: 'Tasks',
    icon: <ListViewIcon />,
    selected: true,
    badge: <CountBadge count={1} label="1 needs you" size="sm" />,
  },
  { href: '/notes', label: 'Notes', icon: <FileTextIcon />, selected: false },
]

function InNavigationExample({
  collapsed,
  switcher,
  colors,
}: InNavigationArgs & { colors?: CSSProperties }) {
  const takeover = useAppFrameTakeover(true)
  return (
    <AppFrameTakeover value={takeover.takeover}>
      <AppFrame
        defaultExpanded={!collapsed}
        style={{ height: '100dvh', ...colors }}
        brand={({ expanded }) =>
          takeover.active ? (
            <AppFrameTakeoverBack onBack={takeover.showNavigation} />
          ) : (
            <strong className="block py-1.5" style={{ textAlign: expanded ? 'start' : 'center' }}>
              {expanded ? 'Workspace' : 'W'}
            </strong>
          )
        }
        navigation={
          takeover.active ? (
            takeover.navigation
          ) : (
            <nav aria-label="Main navigation">
              <AppFrameNavItem label="Inbox" icon={<InboxIcon />} />
              <AppFrameNavItem
                label="Tasks"
                icon={<ListViewIcon />}
                selected
                onClick={takeover.showList}
              />
              <AppFrameNavItem label="Settings" icon={<SettingsIcon />} />
            </nav>
          )
        }
        footer={({ isMobile }) => !isMobile && <AppFrameToggle />}
      >
        <AppFrameTakeoverContent>
          {switcher && <AppFrameNavSwitch label="Lists" items={NAV_SWITCH_ITEMS} />}
          <TaskSidebar tasks={TASKS} startCollapsed={false} links viewport={false} />
        </AppFrameTakeoverContent>
        <div className="p-6 theme-text">Fix the flaky upload test</div>
      </AppFrame>
    </AppFrameTakeover>
  )
}

const inNavigation: StoryObj<InNavigationArgs> = {
  args: { collapsed: false, switcher: true },
  argTypes: {
    collapsed: { control: 'boolean', description: "The frame's rail" },
    switcher: { control: 'boolean', description: 'An `AppFrameNavSwitch` above the list' },
  },
  render: (args) => <InNavigationExample key={String(args.collapsed)} {...args} />,
}

/** Rendered by `AppFrameTakeoverContent`, the list is the app's navigation instead of a second
 *  column beside the page: it scrolls under what stays at its top, takes the navigation's colors,
 *  and marks the open row with the navigation's fill for the current page. The frame's own toggle
 *  and drag handle collapse and size it. Main menu shows the app's navigation; its Tasks item
 *  brings the list back. An `AppFrameNavSwitch` above it moves between sibling lists. */
export const InAppNavigation: StoryObj<InNavigationArgs> = {
  ...inNavigation,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const list = canvas.getByRole('region', { name: 'Tasks' })
    await expect(
      within(list).getByRole('link', { name: /Fix the flaky upload test/ }),
    ).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Close sidebar' })).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Main menu' }))
    await expect(canvas.queryByRole('region', { name: 'Tasks' })).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Tasks' }))
    await expect(canvas.getByRole('region', { name: 'Tasks' })).toBeVisible()
  },
}

/** In the frame's rail, the list shows its rail items at the rail's width, under the switch's
 *  icons. */
export const InAppNavigationRail: StoryObj<InNavigationArgs> = {
  ...inNavigation,
  args: { collapsed: true, switcher: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('link', { name: 'Fix the flaky upload test' })).toBeVisible()
    await expect(canvas.queryByText('Needs you')).toBeNull()
  },
}

/** The same in the dark scheme, where the navigation and the page are both dark. */
export const InAppNavigationDark: StoryObj<InNavigationArgs> = {
  ...inNavigation,
  globals: { mode: 'dark' },
}

const DARK_NAVIGATION = {
  '--theme-sidebar-bg': '#0e2a3b',
  '--theme-sidebar-text': '#e6eef4',
  '--theme-sidebar-hover': '#1d3d51',
  '--theme-sidebar-active-bg': '#dcecf7',
  '--theme-sidebar-active-text': '#0e2a3b',
} as CSSProperties

/** A navigation in colors of its own, dark beside a light page. A row's menu button, open here,
 *  fills in a tint of the navigation's text rather than the page's light panel, so its icon
 *  shows. */
export const InAppNavigationOwnColors: StoryObj<InNavigationArgs> = {
  ...inNavigation,
  render: (args) => (
    <InNavigationExample key={String(args.collapsed)} {...args} colors={DARK_NAVIGATION} />
  ),
  play: async ({ canvasElement }) => {
    const list = within(canvasElement).getByRole('region', { name: 'Tasks' })
    const [button] = within(list).getAllByRole('button', { name: 'More actions' })
    if (!button) {
      throw new Error('no row menu button')
    }
    await userEvent.click(button)
    await expect(await screen.findByRole('menuitem', { name: 'Rename' })).toBeVisible()
    await expect(button).toHaveAttribute('aria-expanded', 'true')
  },
}

const rowNamed = (root: HTMLElement, name: string) => {
  const row = [...root.querySelectorAll<HTMLElement>('[data-sidebar-row]')].find((r) =>
    r.textContent?.includes(name),
  )
  if (!row) {
    throw new Error(`no row named ${name}`)
  }
  return row
}

const hits = (row: Element, x: number, y: number) => row.contains(document.elementFromPoint(x, y))

/** A title too long for its row shows whole beside the row once the pointer rests on it. Beside
 *  it rather than above, the tip leaves the open row before it in view, so a click moves the
 *  highlight straight from that row, and leaves this row's top edge to the pointer, so the row
 *  does not lose its hover there. */
export const ClippedTitle: StoryObj<{ inNavigation: boolean }> = {
  args: { inNavigation: false },
  argTypes: {
    inNavigation: {
      control: 'boolean',
      description: 'The list in the app navigation (`AppFrameTakeoverContent`)',
    },
  },
  render: ({ inNavigation }) =>
    inNavigation ? (
      <InNavigationExample collapsed={false} switcher />
    ) : (
      <TaskSidebar tasks={TASKS} startCollapsed={false} />
    ),
  play: async ({ canvasElement }) => {
    const open = rowNamed(canvasElement, 'Fix the flaky upload test')
    const row = rowNamed(canvasElement, 'Bump the build image')
    await userEvent.hover(within(row).getByText(/^Bump the build image/))
    const tip = await waitFor(() => {
      const shown = document.querySelector('[data-side][data-open]:has(> [data-side])')
      if (!shown) {
        throw new Error('no tooltip open')
      }
      return shown
    })
    const box = row.getBoundingClientRect()
    const before = open.getBoundingClientRect()
    await expect(tip.getBoundingClientRect().left).toBeGreaterThanOrEqual(box.right)
    await expect(hits(open, before.left + 40, before.top + before.height / 2)).toBe(true)
    await expect(hits(row, box.left + 40, box.top + 1)).toBe(true)
  },
}

/** A click moves the highlight to the row in a fade: the open row's tint is a layer under the
 *  row's content that fades in as the last row's fades out. Only the layers' opacity changes. A
 *  fade of the row's own background let Chrome draw that background as it was before for a frame
 *  as the fade ended, which flashed the highlight back onto the row that had been open. */
export const SelectionFade: StoryObj<{ inNavigation: boolean }> = {
  ...ClippedTitle,
  play: async ({ canvasElement }) => {
    const last = rowNamed(canvasElement, 'Fix the flaky upload test')
    const next = rowNamed(canvasElement, 'Write release notes')
    await userEvent.click(within(next).getByText('Write release notes'))
    await waitFor(() => expect(getComputedStyle(next, '::after').opacity).toBe('1'))
    await waitFor(() => expect(getComputedStyle(last, '::after').opacity).toBe('0'))
    for (const row of [last, next]) {
      await expect(getComputedStyle(row).transitionDuration).toBe('0s')
      await expect(getComputedStyle(row, '::after').transitionProperty).toBe('opacity')
    }
  },
}

/** While the host is still fetching, the list sketches its rows in a tint that shows on the
 *  panel, and says once that it is loading. */
export const Loading: StoryObj<{ loading: boolean }> = {
  args: { loading: true },
  argTypes: { loading: { control: 'boolean' } },
  render: (args) => <TaskSidebar tasks={[]} startCollapsed={false} loading={args.loading} />,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('status')).toBeVisible()
  },
}
