import type { Meta, StoryObj } from '@storybook/react-vite'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ContextMenuProvider, useOpenMenu } from '../components/ContextMenu'
import { Modal } from '../components/Modal'
import { SearchInput } from '../components/SearchInput'
import {
  AddIcon,
  FileTextIcon,
  GridIcon,
  InboxIcon,
  IssueIcon,
  ListViewIcon,
  MoreIcon,
  PinFilledIcon,
  ProjectIcon,
  SearchIcon,
  SettingsIcon,
} from '../icons'
import {
  AppFrame,
  AppFrameListTakeover,
  AppFrameNavGroup,
  AppFrameNavItem,
  AppFrameNavSwitch,
  type AppFrameProps,
  AppFrameTakeover,
  AppFrameTakeoverBack,
  AppFrameToggle,
  useAppFrame,
  useAppFrameTakeover,
} from './index'

function Header() {
  const { isMobile } = useAppFrame()
  return (
    <header
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        minHeight: 48,
        padding: '0 16px',
        borderBottom: '1px solid var(--theme-border)',
      }}
    >
      {isMobile && <AppFrameToggle />}
      <h1 style={{ fontSize: 18, fontWeight: 600 }}>Projects</h1>
    </header>
  )
}
/** `loadMs` makes each page take that long to load, with `navigating` set meanwhile. */
function Demo({ loadMs, ...args }: AppFrameProps & { loadMs?: number }) {
  const [active, setActive] = useState('Projects')
  const [pinned, setPinned] = useState(['Climate research', 'Materials lab'])
  const [loading, setLoading] = useState(false)
  // The page on its way: a later choice replaces it, as a router drops a navigation it overtakes.
  const load = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(load.current), [])
  const go = (label: string) => {
    if (loadMs === undefined) {
      setActive(label)
      return
    }
    clearTimeout(load.current)
    setLoading(true)
    load.current = setTimeout(() => {
      setActive(label)
      setLoading(false)
    }, loadMs)
  }
  return (
    <AppFrame
      {...args}
      navigating={loadMs === undefined ? args.navigating : loading}
      navigationKey={active}
      brand={
        args.brand ??
        (({ expanded }) => (
          <strong
            style={{ display: 'block', padding: '6px 0', textAlign: expanded ? 'start' : 'center' }}
          >
            {expanded ? 'Workspace' : 'W'}
          </strong>
        ))
      }
      navigation={
        <nav aria-label="Main navigation">
          {[
            { label: 'Overview', icon: GridIcon },
            { label: 'Projects', icon: ListViewIcon },
            { label: 'Settings', icon: SettingsIcon },
          ].map(({ label, icon: Icon }) => (
            <AppFrameNavItem
              key={label}
              label={label}
              icon={<Icon />}
              selected={active === label}
              onClick={() => go(label)}
            />
          ))}
          <AppFrameNavGroup
            label="Pinned"
            icon={<PinFilledIcon />}
            selected={pinned.includes(active)}
            count={pinned.length}
          >
            {pinned.map((label) => (
              <AppFrameNavItem
                key={label}
                label={label}
                icon={<ListViewIcon />}
                selected={active === label}
                onClick={() => go(label)}
                action={
                  <button
                    type="button"
                    aria-label={`Unpin ${label}`}
                    style={{ display: 'flex', width: 16, height: 16 }}
                    onClick={() => setPinned(pinned.filter((p) => p !== label))}
                  >
                    <PinFilledIcon />
                  </button>
                }
              />
            ))}
          </AppFrameNavGroup>
        </nav>
      }
      footer={({ isMobile }) => !isMobile && <AppFrameToggle />}
      header={<Header />}
    >
      <div style={{ padding: 24 }}>
        <h2 style={{ fontSize: 20, marginBottom: 8 }}>Shared projects</h2>
        <p style={{ color: 'var(--theme-muted-text-color)', marginBottom: 24 }}>
          Choose a project to view its resources and members.
        </p>
        {['Climate research', 'Materials lab', 'Team operations'].map((name, i) => (
          <div
            key={name}
            style={{
              display: 'flex',
              gap: 12,
              padding: '16px 0',
              borderTop: '1px solid var(--theme-border)',
            }}
          >
            <span style={{ flex: 1 }}>{name}</span>
            <span style={{ color: 'var(--theme-muted-text-color)' }}>{[8, 12, 4][i]} members</span>
          </div>
        ))}
      </div>
    </AppFrame>
  )
}
const meta = {
  title: 'UI/App frame',
  component: AppFrame,
  render: Demo,
  parameters: { layout: 'fullscreen' },
  args: {
    navigation: null,
    children: null,
    defaultExpanded: true,
    defaultWidth: 240,
    minWidth: 200,
    maxWidth: 400,
    railWidth: 64,
    resizable: true,
    mobileBreakpoint: 768,
    fullBleed: false,
    style: { height: 560 },
  },
  argTypes: {
    defaultExpanded: { control: 'boolean' },
    expanded: { control: 'boolean' },
    onExpandedChange: { action: 'expanded' },
    defaultWidth: { control: { type: 'range', min: 160, max: 400, step: 8 } },
    width: { control: 'number' },
    onWidthChange: { action: 'width' },
    minWidth: { control: 'number' },
    maxWidth: { control: 'number' },
    railWidth: { control: 'number' },
    resizable: { control: 'boolean' },
    mobileBreakpoint: { control: 'number' },
    navigationKey: { control: 'text' },
    navigationResetKey: { control: 'text' },
    sidebarProps: { control: 'object' },
    fullBleed: { control: 'boolean' },
    labels: { control: 'object' },
    mainId: { control: 'text' },
    mainClassName: { control: 'text' },
    className: { control: 'text' },
    style: { control: 'object' },
    banner: { control: 'text' },
    navigating: { control: 'boolean' },
    brand: { control: false },
    navigation: { control: false },
    header: { control: false },
    footer: { control: false },
    children: { control: false },
  },
} satisfies Meta<typeof AppFrame>
export default meta
type Story = StoryObj<typeof meta>
const sessions: { label: string; detail?: string; color?: string }[] = [
  { label: 'Refactor the importer', detail: 'Running', color: 'var(--theme-success)' },
  {
    label: 'Summarize last week',
    detail: 'Waiting for you',
    color: 'var(--theme-warning)',
  },
  { label: 'Fix flaky upload test', detail: 'Finished 2 hours ago' },
  { label: 'Draft release notes', detail: 'Finished yesterday' },
]
const longSessions: typeof sessions = [
  {
    label: 'Run the integration suite against the staging cluster',
    color: 'var(--theme-success)',
  },
  { label: 'Find why the nightly sync skips idle partitions' },
  {
    label: 'Review the network access changes in the open pull request',
    detail: 'Waiting for you',
    color: 'var(--theme-warning)',
  },
  { label: 'Short label' },
]
function StatusDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      style={{ width: 8, height: 8, borderRadius: '50%', background: color, margin: 'auto' }}
    />
  )
}
function DetailsDemo({ items = sessions, ...args }: AppFrameProps & { items?: typeof sessions }) {
  const [active, setActive] = useState(items[0]?.label ?? '')
  return (
    <AppFrame
      {...args}
      brand={({ expanded }) => (
        <strong
          style={{ display: 'block', padding: '6px 0', textAlign: expanded ? 'start' : 'center' }}
        >
          {expanded ? 'Workspace' : 'W'}
        </strong>
      )}
      navigation={
        <nav aria-label="Main navigation">
          <AppFrameNavItem label="New session" icon={<AddIcon />} />
          <AppFrameNavGroup label="Sessions" collapsible={false}>
            {items.map(({ label, detail, color }) => (
              <AppFrameNavItem
                key={label}
                label={label}
                {...(detail ? { detail } : {})}
                {...(color ? { icon: <StatusDot color={color} /> } : {})}
                selected={active === label}
                onClick={() => setActive(label)}
                action={
                  <button
                    type="button"
                    aria-label={`More actions for ${label}`}
                    style={{ display: 'flex', width: 16, height: 16 }}
                  >
                    <MoreIcon />
                  </button>
                }
              />
            ))}
          </AppFrameNavGroup>
        </nav>
      }
      footer={({ isMobile }) => !isMobile && <AppFrameToggle />}
      header={<Header />}
    >
      <div style={{ padding: 24 }}>{active}</div>
    </AppFrame>
  )
}
const takeoverGroups = [
  {
    key: 'needs',
    label: 'Needs you',
    rows: [{ key: 'pool', label: 'Resize the node pool', detail: 'Needs approval', time: '2m' }],
  },
  {
    key: 'recent',
    label: 'Recent',
    rows: [
      { key: 'flaky', label: 'Flaky sign-in test', time: '3h' },
      { key: 'report', label: 'Queue time report', time: '1d' },
    ],
  },
]
const LONG_GROUPS: [string, number][] = [
  ['Needs you', 4],
  ['Pinned', 6],
  ['Cluster upgrades', 14],
  ['Docs site', 9],
  ['Running', 7],
  ['Today', 28],
  ['Yesterday', 33],
  ['Previous 7 days', 45],
  ['Older', 60],
]
const TASKS = [
  'Fix the flaky sign-in test',
  'Resize the node pool',
  'Queue time report',
  'Upgrade the cluster to the latest release',
  'Investigate slow builds',
  'Write docs for storage mounts',
  'Migrate the billing export',
  'Add retries to the uploader',
  'Clean up old snapshots',
  'Tune the scheduler limits',
  'Review access rules',
  'Profile memory in the worker',
]
const AGES = ['now', '2m', '14m', '1h', '3h', '9h', '1d', '2d', '5d', '2w', '1mo']
/** The first `rows` of a long list, in groups as a busy one has them. */
function longTakeoverGroups(rows: number) {
  let next = 0
  return LONG_GROUPS.map(([label, size]) => ({
    key: label.toLowerCase().replaceAll(' ', '-'),
    label,
    rows: Array.from({ length: Math.max(0, Math.min(size, rows - next)) }, () => {
      const n = next++
      return {
        key: `s${n + 1}`,
        label: `${TASKS[n % TASKS.length]} ${Math.floor(n / TASKS.length) + 1}`,
        time: AGES[(n * 5) % AGES.length],
        ...(n % 3 === 0 ? { detail: n % 2 ? 'Needs approval' : 'build-01' } : {}),
      }
    }),
  })).filter((group) => group.rows.length > 0)
}
const listSwitchItems = [
  { href: '/sessions', label: 'Sessions', icon: <ListViewIcon />, selected: true },
  { href: '/notes', label: 'Notes', icon: <FileTextIcon />, selected: false },
]
function SessionsPage({
  empty,
  top,
  header,
  groupsStorageKey,
  rows,
}: {
  empty: boolean
  top: boolean
  header: boolean
  groupsStorageKey: string
  rows: number | undefined
}) {
  const groups = rows === undefined ? takeoverGroups : longTakeoverGroups(rows)
  const [open, setOpen] = useState<string | null>(rows === undefined ? 'flaky' : 's150')
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const openMenu = useOpenMenu()
  return (
    <>
      <AppFrameListTakeover
        header={header && <AppFrameNavSwitch label="Lists" items={listSwitchItems} />}
        newItem={{ label: 'New session', selected: open === null, onClick: () => setOpen(null) }}
        top={
          top && (
            <AppFrameNavItem
              label="Search sessions"
              icon={<SearchIcon />}
              aria-haspopup="dialog"
              onClick={() => setSearching(true)}
            />
          )
        }
        groups={
          empty
            ? []
            : groups.map((group) => ({
                ...group,
                rows: group.rows.map((row) => ({
                  ...row,
                  selected: row.key === open,
                  onClick: () => setOpen(row.key),
                  menuItems: [{ label: 'Archive', onClick: () => {} }],
                })),
              }))
        }
        groupsStorageKey={groupsStorageKey}
        empty={<p style={{ padding: '8px 12px', fontSize: 13 }}>No sessions yet</p>}
        openMenu={openMenu}
      >
        <Modal
          open={searching}
          onClose={() => setSearching(false)}
          title="Search sessions"
          size="sm"
          closeButton
        >
          <SearchInput label="Search sessions" value={query} onValueChange={setQuery} />
        </Modal>
      </AppFrameListTakeover>
      <div style={{ padding: 24 }}>{open ?? 'New session'}</div>
    </>
  )
}
type TakeoverArgs = AppFrameProps & {
  empty?: boolean
  top?: boolean
  header?: boolean
  groupsStorageKey?: string
  /** A long list of this many rows, in place of the short one. */
  rows?: number
}
function TakeoverDemo({
  empty = false,
  top = false,
  header = false,
  groupsStorageKey = 'storyTakeoverGroups',
  rows,
  ...args
}: TakeoverArgs) {
  // The story's page always has a list; a host also asks for a narrow viewport.
  const takeover = useAppFrameTakeover(true)
  return (
    <ContextMenuProvider>
      <AppFrameTakeover value={takeover.takeover}>
        <AppFrame
          {...args}
          brand={
            takeover.active ? (
              <AppFrameTakeoverBack onBack={takeover.showNavigation} />
            ) : (
              <strong style={{ display: 'block', padding: '6px 0' }}>Workspace</strong>
            )
          }
          navigation={
            takeover.active ? (
              takeover.navigation
            ) : (
              <nav aria-label="Main navigation">
                <AppFrameNavItem label="Inbox" icon={<InboxIcon />} />
                <AppFrameNavItem label="Sessions" icon={<ListViewIcon />} selected />
                <AppFrameNavItem label="Settings" icon={<SettingsIcon />} />
              </nav>
            )
          }
          header={<Header />}
        >
          <SessionsPage
            empty={empty}
            top={top}
            header={header}
            groupsStorageKey={groupsStorageKey}
            rows={rows}
          />
        </AppFrame>
      </AppFrameTakeover>
    </ContextMenuProvider>
  )
}
/** A page's own list takes the place of the app's navigation, with a way back to it, rather than open a second drawer. Each row keeps its menu behind a button that is always shown. */
export const ListTakeover: StoryObj<TakeoverArgs> = {
  render: TakeoverDemo,
  args: { empty: false, top: false, header: false },
  argTypes: {
    empty: { control: 'boolean' },
    top: { control: 'boolean' },
    header: { control: 'boolean', description: 'An `AppFrameNavSwitch` above the new item' },
  },
}
/** A switch above the list moves between it and a sibling's, such as two kinds of list that share the navigation. The open one is the current page, in a tonal thumb, so the navigation's fill stays with the open row. */
export const ListTakeoverSwitch: StoryObj<TakeoverArgs> = {
  render: TakeoverDemo,
  args: { empty: false, top: true, header: true },
  play: async ({ canvasElement }) => {
    const lists = within(canvasElement).getByRole('navigation', { name: 'Lists' })
    await expect(within(lists).getByRole('link', { name: 'Sessions' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await expect(within(lists).getByRole('link', { name: 'Notes' })).not.toHaveAttribute(
      'aria-current',
    )
  },
}
/** In the rail, the switch's items are the navigation's icon items, named by their tooltips, and
 *  Main menu is its arrow alone. */
export const ListTakeoverSwitchRail: StoryObj<TakeoverArgs> = {
  render: TakeoverDemo,
  args: { empty: false, top: true, header: true, defaultExpanded: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: 'Main menu' })).toBeVisible()
    const lists = canvas.getByRole('navigation', { name: 'Lists' })
    await expect(within(lists).getByRole('link', { name: 'Sessions' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  },
}
/** With nothing to list, the page says so under the item that starts one. */
export const ListTakeoverEmpty: StoryObj<TakeoverArgs> = {
  render: TakeoverDemo,
  args: { empty: true },
}
/** The page can put more items under the one that starts a new one, such as one that opens its search. */
export const ListTakeoverMoreItems: StoryObj<TakeoverArgs> = {
  render: TakeoverDemo,
  args: { empty: false, top: true },
}
/** In a phone's drawer, a long list draws the rows through the reader's place first and the rest
 *  once those show, or all at once when that place is far down, as here. The drawer opens where
 *  the reader left the list, scrolled the least that shows the selected row: here the 150th. */
export const ListTakeoverLong: StoryObj<TakeoverArgs> = {
  render: TakeoverDemo,
  args: { top: true, rows: 206, groupsStorageKey: 'storyTakeoverLongGroups' },
  argTypes: { rows: { control: { type: 'number', min: 0, max: 206 } } },
}
const TAKEOVER_FOLDED_KEY = 'storyTakeoverFoldedGroups'
/** A group's heading folds its rows away and brings them back, and the list remembers which
 *  groups are folded, in the same place as the list it stands in for. A folded group shows how
 *  many rows it holds. Recent starts folded here. */
export const ListTakeoverFoldedGroups: StoryObj<TakeoverArgs & { folded: string[] }> = {
  args: { folded: ['recent'] },
  argTypes: {
    folded: {
      control: 'check',
      options: takeoverGroups.map((group) => group.key),
      description: 'The groups the list remembers folded (`groupsStorageKey`)',
    },
  },
  render: ({ folded, ...args }) => {
    localStorage.setItem(TAKEOVER_FOLDED_KEY, JSON.stringify(folded))
    return <TakeoverDemo key={folded.join()} {...args} groupsStorageKey={TAKEOVER_FOLDED_KEY} />
  },
}

/** Items can carry a second line, and need no icon: a row with none starts at its label, and the rail shows its first letter. */
export const ItemDetails: Story = { render: DetailsDemo }
/** A long label ends in an ellipsis and leaves the row's action inside the sidebar, with a second line or without one. */
export const LongLabels: Story = {
  render: (args) => <DetailsDemo {...args} items={longSessions} />,
}
export const ItemDetailsCollapsed: Story = {
  render: DetailsDemo,
  args: { defaultExpanded: false },
}
function Swatch({ color, letter }: { color: string; letter: string }) {
  return (
    <span
      aria-hidden
      style={{
        display: 'grid',
        placeItems: 'center',
        width: 16,
        height: 16,
        borderRadius: 4,
        background: color,
        color: 'white',
        fontSize: 10,
        fontWeight: 600,
      }}
    >
      {letter}
    </span>
  )
}
function More({ name }: { name: string }) {
  return (
    <button
      type="button"
      aria-label={`More actions for ${name}`}
      style={{ display: 'flex', width: 16, height: 16 }}
    >
      <MoreIcon />
    </button>
  )
}
function NestedDemo(args: AppFrameProps) {
  const [active, setActive] = useState('Runbooks')
  const item = (label: string, icon?: ReactNode) => (
    <AppFrameNavItem
      key={label}
      label={label}
      icon={icon}
      selected={active === label}
      onClick={() => setActive(label)}
    />
  )
  const page = (label: string, children: ReactNode) => (
    <AppFrameNavGroup
      label={label}
      icon={<FileTextIcon />}
      href={`#${label.toLowerCase()}`}
      current={active === label}
      onClick={(event) => {
        event.preventDefault()
        setActive(label)
      }}
      action={<More name={label} />}
    >
      {children}
    </AppFrameNavGroup>
  )
  const team = (name: string, color: string, children: ReactNode) => (
    <AppFrameNavGroup
      label={name}
      icon={<Swatch color={color} letter={name.charAt(0)} />}
      action={<More name={name} />}
    >
      {children}
    </AppFrameNavGroup>
  )
  return (
    <AppFrame
      {...args}
      brand={({ expanded }) => (
        <strong
          style={{ display: 'block', padding: '6px 0', textAlign: expanded ? 'start' : 'center' }}
        >
          {expanded ? 'Workspace' : 'W'}
        </strong>
      )}
      navigation={
        <nav aria-label="Main navigation">
          {item('Inbox', <InboxIcon />)}
          <AppFrameNavGroup
            label="Teams"
            collapsible={false}
            action={
              <button
                type="button"
                aria-label="New team"
                style={{ display: 'flex', width: 16, height: 16 }}
              >
                <AddIcon />
              </button>
            }
          >
            {team(
              'Platform',
              'oklch(0.6 0.15 250)',
              <>
                {item('Issues', <IssueIcon />)}
                {item('Projects', <ProjectIcon />)}
                {page(
                  'Docs',
                  <>
                    {item('Onboarding', <FileTextIcon />)}
                    {page('Runbooks', item('Deploys', <FileTextIcon />))}
                  </>,
                )}
                {team('Storage', 'oklch(0.6 0.15 150)', item('Storage issues', <IssueIcon />))}
              </>,
            )}
            {team('Research', 'oklch(0.6 0.15 30)', item('Research issues', <IssueIcon />))}
          </AppFrameNavGroup>
        </nav>
      }
      footer={({ isMobile }) => !isMobile && <AppFrameToggle />}
      header={<Header />}
    >
      <div style={{ padding: 24 }}>{active}</div>
    </AppFrame>
  )
}
/** A group inside another is a row with its own icon and actions, and a group can be a page too, folded from the chevron at its end. */
export const NestedGroups: Story = { render: NestedDemo }
export const NestedGroupsCollapsed: Story = {
  render: NestedDemo,
  args: { defaultExpanded: false },
}
export const Expanded: Story = {}
export const Collapsed: Story = { args: { defaultExpanded: false } }
export const Compact: Story = { args: { minWidth: 168, defaultWidth: 184 } }
export const NarrowLabels: Story = {
  args: { minWidth: 168, defaultWidth: 168 },
  render: (args) => (
    <AppFrame
      {...args}
      brand={<strong>Workspace</strong>}
      navigation={
        <nav aria-label="Main navigation">
          {[
            'Overview',
            'Project administration',
            'Pending review requests',
            'Organization settings',
          ].map((label, index) => (
            <AppFrameNavItem
              key={label}
              href={`#${index}`}
              label={label}
              icon={<GridIcon />}
              selected={index === 1}
              badge={index === 2 ? 127 : undefined}
            />
          ))}
        </nav>
      }
      footer={<AppFrameToggle />}
      header={<Header />}
    >
      <p style={{ padding: 24 }}>Long navigation labels stay within the resized sidebar.</p>
    </AppFrame>
  ),
}
export const ShortSidebar: Story = {
  ...NarrowLabels,
  args: { ...NarrowLabels.args, style: { height: 200 } },
}
export const FullBleed: Story = { args: { fullBleed: true } }
/** While the next page loads, `navigating` runs a thin bar along the top of the content, over
 *  the header. Here each page in the navigation takes 1.5 seconds to load. */
export const Navigating: Story = {
  render: (args) => <Demo {...args} loadMs={1500} />,
  play: async ({ canvasElement }) => {
    const bar = () => canvasElement.querySelector('.pw-frame-surface [data-navigation-progress]')
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Settings' }))
    await waitFor(() => expect(bar()).not.toBeNull())
    await waitFor(() => expect(bar()).toBeNull(), { timeout: 4000 })
  },
}
export const FixedWidth: Story = { args: { resizable: false } }
export const ControlledResize: Story = {
  render: (args) => {
    const [width, setWidth] = useState(240)
    const [commits, setCommits] = useState(0)
    return (
      <AppFrame
        {...args}
        width={width}
        onWidthChange={(next) => {
          setWidth(next)
          setCommits((count) => count + 1)
        }}
        brand={({ expanded }) => (
          <strong style={{ display: 'block', textAlign: expanded ? 'start' : 'center' }}>
            {expanded ? 'Workspace' : 'W'}
          </strong>
        )}
        navigation={<AppFrameNavItem label="Projects" icon={<ListViewIcon />} selected />}
        footer={<AppFrameToggle />}
        header={<Header />}
      >
        <div style={{ padding: 24 }}>
          <p>Saved width: {width}px</p>
          <p>Width updates: {commits}</p>
          <p>Drag the sidebar edge. The saved preference updates once when you release it.</p>
        </div>
      </AppFrame>
    )
  },
}
export const ExternalLinks: Story = {
  render: (args) => (
    <AppFrame
      {...args}
      brand={({ expanded }) => (
        <strong style={{ display: 'block', textAlign: expanded ? 'start' : 'center' }}>
          {expanded ? 'Workspace' : 'W'}
        </strong>
      )}
      navigation={
        <nav aria-label="Main navigation">
          <AppFrameNavItem label="Projects" icon={<ListViewIcon />} selected />
          <AppFrameNavItem
            label="Documentation"
            icon={<GridIcon />}
            href="https://example.com/docs"
            target="_blank"
          />
        </nav>
      }
      footer={<AppFrameToggle />}
      header={<Header />}
    >
      <p style={{ padding: 24 }}>
        New-tab destinations stay named in both the expanded sidebar and icon rail.
      </p>
    </AppFrame>
  ),
}
export const SectionNavigation: Story = {
  render: (args) => {
    const [route, setRoute] = useState('projects/1')
    return (
      <AppFrame
        {...args}
        navigationKey={route}
        navigationResetKey={route.split('/')[0] ?? route}
        sidebarProps={{ 'aria-label': 'Workspace navigation' }}
        brand={<strong>Workspace</strong>}
        navigation={
          <nav aria-label="Main navigation">
            {Array.from({ length: 24 }, (_, i) => `projects/${i + 1}`).map((project) => (
              <AppFrameNavItem
                key={project}
                label={`Project ${project.split('/')[1]}`}
                icon={<ListViewIcon />}
                selected={route === project}
                onClick={() => setRoute(project)}
              />
            ))}
          </nav>
        }
        footer={<AppFrameToggle />}
        header={<Header />}
      >
        <div style={{ padding: 24 }}>
          <p>{route}</p>
          <p>Scroll navigation, then select another project. The list stays in place.</p>
          <button type="button" onClick={() => setRoute('settings')}>
            Switch to settings
          </button>
        </div>
      </AppFrame>
    )
  },
}
const jumpSections = Array.from({ length: 12 }, (_, s) => s + 1).map((n) => ({
  id: `section-${n}`,
  title: `Section ${n}`,
  settings: Array.from({ length: 6 }, (_, r) => `Setting ${n}.${r + 1}`),
}))
const visuallyHidden = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
} as const
/** A jump to a section of a long page, as a fragment link or `scrollIntoView()` makes, scrolls
 *  the page alone: the frame around it stays in place, its brand and header in view, even when
 *  the page holds visually hidden labels far below the fold. */
export const JumpToSection: Story = {
  args: {
    banner: (
      <div
        style={{
          padding: '6px 16px',
          background: 'var(--theme-accent)',
          color: 'var(--theme-accent-text)',
        }}
      >
        Scheduled maintenance on Saturday, 09:00–10:00 UTC.
      </div>
    ),
  },
  render: (args) => (
    <AppFrame
      {...args}
      brand={<strong style={{ display: 'block', padding: '6px 0' }}>Workspace</strong>}
      navigation={
        <nav aria-label="Main navigation">
          <AppFrameNavItem label="Settings" icon={<SettingsIcon />} selected />
        </nav>
      }
      footer={<AppFrameToggle />}
      header={<Header />}
    >
      <div style={{ padding: 24 }}>
        <button
          type="button"
          onClick={() => document.getElementById('section-12')?.scrollIntoView({ block: 'start' })}
        >
          Jump to Section 12
        </button>
        {jumpSections.map(({ id, title, settings }) => (
          <section key={id} id={id} style={{ paddingTop: 24 }}>
            <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>{title}</h2>
            {settings.map((setting) => (
              <div
                key={setting}
                style={{ padding: '8px 0', borderTop: '1px solid var(--theme-border)' }}
              >
                <span style={visuallyHidden}>Index </span>
                {setting}
              </div>
            ))}
          </section>
        ))}
      </div>
    </AppFrame>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Jump to Section 12' }))
    const main = canvasElement.querySelector('main')
    await waitFor(() => expect(main?.scrollTop).toBeGreaterThan(0))
    for (const part of ['.pw-frame-body', '.pw-frame-surface']) {
      await expect(canvasElement.querySelector(part)?.scrollTop).toBe(0)
    }
    await expect(canvas.getByText('Workspace')).toBeVisible()
  },
}
export const Banner: Story = {
  args: {
    banner: (
      <div
        style={{
          padding: '6px 16px',
          background: 'var(--theme-accent)',
          color: 'var(--theme-accent-text)',
        }}
      >
        Scheduled maintenance on Saturday, 09:00–10:00 UTC.
      </div>
    ),
  },
}
export const Dark: Story = { globals: { mode: 'dark' } }
function CustomNavigationDemo(args: AppFrameProps) {
  const [active, setActive] = useState('Projects')
  return (
    <AppFrame
      {...args}
      navigationKey={active}
      brand={({ expanded }) => <strong>{expanded ? 'Workspace' : 'W'}</strong>}
      navigation={({ expanded, isMobile }) => (
        <nav aria-label="Main navigation">
          {[
            { label: 'Overview', icon: GridIcon },
            { label: 'Projects', icon: ListViewIcon },
            { label: 'Settings', icon: SettingsIcon },
          ].map(({ label, icon: Icon }) => (
            <button
              key={label}
              type="button"
              aria-label={label}
              aria-current={active === label ? 'page' : undefined}
              onClick={() => setActive(label)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: expanded ? 'start' : 'center',
                gap: 8,
                minHeight: isMobile ? 44 : 40,
                padding: expanded ? '8px 12px' : 0,
                border: '1px solid var(--theme-border)',
                borderRadius: 4,
                background: active === label ? 'var(--theme-sidebar-active-bg)' : 'transparent',
                color: active === label ? 'var(--theme-sidebar-active-text)' : 'inherit',
                cursor: 'pointer',
              }}
            >
              <Icon style={{ width: 18, height: 18, flexShrink: 0 }} />
              {expanded && label}
            </button>
          ))}
        </nav>
      )}
      footer={({ isMobile }) => !isMobile && <AppFrameToggle />}
      header={<Header />}
    >
      <div style={{ padding: 24 }}>
        <h2 style={{ fontSize: 20, marginBottom: 8 }}>{active}</h2>
        <p>The host styles these navigation buttons. The frame owns layout and its controls.</p>
      </div>
    </AppFrame>
  )
}
export const CustomNavigation: Story = {
  render: CustomNavigationDemo,
  parameters: {
    docs: {
      description: {
        story:
          'Custom navigation can use @parallelworks/ui/app-frame/layout.css alone. AppFrameNavItem requires navigation.css as well, or the combined app-frame.css import.',
      },
    },
  },
}
export const Mobile: Story = {
  args: { mobileBreakpoint: 10000, style: { width: 390, maxWidth: '100%', height: 700 } },
}
export const MobileOpen: Story = {
  ...Mobile,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Open navigation' }))
    await expect(canvas.getByRole('dialog', { name: 'Main navigation' })).toBeVisible()
  },
}
/** A brand that links home, as most apps' does, shows its whole focus ring in the drawer. */
export const MobileBrandLink: Story = {
  ...Mobile,
  args: {
    ...Mobile.args,
    brand: (
      <a href="#home" style={{ display: 'block', padding: '6px 0', fontWeight: 600 }}>
        Workspace
      </a>
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Open navigation' }))
    const drawer = canvas.getByRole('dialog', { name: 'Main navigation' })
    await expect(drawer).toBeVisible()
    await userEvent.tab()
    await expect(within(drawer).getByRole('link', { name: 'Workspace' })).toHaveFocus()
  },
}
export const MobileBanner: Story = {
  ...MobileOpen,
  args: { ...Mobile.args, ...Banner.args, defaultWidth: 208 },
}
export const MobileRtl: Story = {
  ...MobileBanner,
  render: (args) => (
    <div dir="rtl">
      <Demo {...args} />
    </div>
  ),
}
export const MobileSectionNavigation: Story = {
  ...SectionNavigation,
  args: { ...Mobile.args },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Open navigation' }))
    const project = canvas.getByRole('button', { name: 'Project 24' })
    project.scrollIntoView({ block: 'nearest' })
    const scroll = project.closest('.pw-frame-links')
    const position = scroll?.scrollTop
    await userEvent.click(project)
    await userEvent.click(canvas.getByRole('button', { name: 'Open navigation' }))
    await expect(canvas.getByRole('button', { name: 'Project 24' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await expect(
      canvas.getByRole('button', { name: 'Project 24' }).closest('.pw-frame-links')?.scrollTop,
    ).toBe(position)
  },
}
export const KeyboardResize: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const splitter = canvas.getByRole('separator')
    splitter.focus()
    await userEvent.keyboard('{End}')
    await expect(splitter).toHaveAttribute('aria-valuenow', '400')
    await userEvent.keyboard('{Home}{ArrowLeft}')
    await expect(splitter).toHaveAttribute('aria-valuenow', '64')
    await userEvent.keyboard('{ArrowRight}')
    await expect(splitter).toHaveAttribute('aria-valuenow', '200')
  },
}
