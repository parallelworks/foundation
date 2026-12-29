import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import { type OpenMenu, useContextMenu } from '../components/ContextMenu'
import type { MenuEntry } from '../components/MenuEntries'
import { StatusBadge } from '../components/StatusBadge'
import { StatusLabel } from '../components/StatusLabel'
import { Table } from '../components/Table'
import { FileTextIcon, StopIcon } from '../icons'
import { GroupRow, ListRow, ListRowActionsProvider } from './ListPage'
import { ListActionsHeader, listTableProps, NameCell, RowSelectCheckbox } from './ListTable'
import { MoreButton, rowContextMenuProps, useRowMenuActive } from './rowMenu'

const meta: Meta = {
  title: 'UI/List',
}
export default meta

const ROWS = [
  {
    id: 'a',
    name: 'gpu-cluster',
    subtitle: 'aws · us-east-1',
    status: 'ready',
  },
  {
    id: 'b',
    name: 'archive-bucket',
    subtitle: 'gcp · us-central1',
    status: 'ready',
  },
  {
    id: 'c',
    name: 'dev-workspace',
    subtitle: 'azure · eastus',
    status: 'stopped',
  },
]

function rowMenuItems(name: string): MenuEntry[] {
  return [
    { label: 'Open', onClick: () => {} },
    { label: 'Open console', href: 'https://example.com/console', target: '_blank' },
    { label: 'Copy name', copy: { text: name, label: 'name' } },
    { label: 'Delete', destructive: true, onClick: () => {} },
  ]
}

function DemoRow({ row, openMenu }: { row: (typeof ROWS)[number]; openMenu: OpenMenu }) {
  const { active, openMenu: openRowMenu } = useRowMenuActive(openMenu)
  const items = rowMenuItems(row.name)
  return (
    <tr
      className={active ? 'group theme-hover' : 'group hover:theme-hover'}
      {...rowContextMenuProps(openRowMenu, items)}
    >
      <Table.Item className="w-10">
        <div className="flex items-center gap-1">
          <RowSelectCheckbox checked={false} label={`Select ${row.name}`} onToggle={() => {}} />
          <MoreButton open={active} onOpen={(button) => openRowMenu(button, items)} />
        </div>
      </Table.Item>
      <NameCell
        icon={<span className="h-4 w-4 rounded-sm bg-(--theme-accent)" />}
        name={row.name}
        subtitle={row.subtitle}
        href={null}
      />
      <Table.Item>
        <StatusBadge variant={row.status === 'ready' ? 'success' : 'muted'}>
          {row.status}
        </StatusBadge>
      </Table.Item>
    </tr>
  )
}

/** Every row opens the one menu, from its ⋯ button or a right-click. */
function ListDemo() {
  const { openMenu, contextMenu } = useContextMenu()
  return (
    <div className="max-w-2xl">
      <Table {...listTableProps}>
        <ListActionsHeader actionCount={1} />
        <Table.Header>Name</Table.Header>
        <Table.Header>Status</Table.Header>
        <GroupRow label="Connected resources" count={ROWS.length} colSpan={3} />
        {ROWS.map((row) => (
          <DemoRow key={row.id} row={row} openMenu={openMenu} />
        ))}
      </Table>
      {contextMenu}
    </div>
  )
}

export const RowsWithContextMenu: StoryObj = {
  render: () => <ListDemo />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const buttons = await canvas.findAllByRole('button', {
      name: /more actions/i,
    })
    await userEvent.click(buttons[0] as HTMLElement)
    await expect(await screen.findByRole('menuitem', { name: 'Open' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    // A right-click inside the element, as a pointer's lands.
    const area = canvas.getByText('archive-bucket')
    const { left, top } = area.getBoundingClientRect()
    fireEvent.contextMenu(area, { clientX: left + 8, clientY: top + 8 })
    await expect(await screen.findByRole('menuitem', { name: 'Delete' })).toBeVisible()
  },
}

interface LinkedRowsArgs {
  selecting: boolean
  alwaysShowActions: boolean
}

/** Rows that open something have a link, the name's: it shows its URL on hover and opens in a
 *  new tab as any link does, and a click anywhere else on the row opens it too, in a new tab with
 *  a modified or middle click. Its focus ring is drawn around the row. A pinned action that
 *  navigates, such as Logs, is a link too. While selecting, a plain click selects the row
 *  instead. */
export const LinkedRows: StoryObj<LinkedRowsArgs> = {
  args: { selecting: false, alwaysShowActions: true },
  argTypes: {
    selecting: { control: 'boolean', description: 'Multi-selection active: a click selects.' },
    alwaysShowActions: { control: 'boolean', description: 'Pinned actions show at rest.' },
  },
  render: ({ selecting, alwaysShowActions }) => (
    <LinkedRowsDemo {...{ selecting, alwaysShowActions }} />
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const name = canvas.getByRole('link', { name: /gpu-cluster/ })
    await expect(name).toHaveAttribute('href', '/clusters/a?tab=overview')
    if (args.selecting) {
      await expect(name).not.toHaveAttribute('data-row-link')
    } else {
      await expect(name).toHaveAttribute('data-row-link')
      await userEvent.click(canvas.getAllByText('ready')[0] as HTMLElement)
      await expect(canvas.getByRole('status')).toHaveTextContent('Opened /clusters/a?tab=overview')
    }
    const logs = canvas.getAllByRole('link', { name: 'Logs' })[0]
    await expect(logs).toHaveAttribute('href', '/clusters/a/logs#latest')
  },
}

/** A row's text selected to copy it, such as its status: the press dragged over it, let go,
 *  is a click on the row, but it doesn't open the row. The next click does. */
export const SelectedRowText: StoryObj<LinkedRowsArgs> = {
  ...LinkedRows,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const status = canvas.getAllByText('ready')[1] as HTMLElement
    // As the drag leaves it: the play can't drag the browser's own selection.
    const range = document.createRange()
    range.selectNodeContents(status)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    fireEvent.click(status)
    await expect(canvas.getByRole('status')).toHaveTextContent('Nothing opened')
    await expect(window.getSelection()?.toString()).toBe('ready')
  },
}

function LinkedRowsDemo({ selecting, alwaysShowActions }: LinkedRowsArgs) {
  const { openMenu, contextMenu } = useContextMenu()
  // Where the rows' clicks went, as a host's router would go there.
  const [opened, setOpened] = useState<string | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const toggle = (id: string) =>
    setSelected((ids) => (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]))
  // Wide enough (44rem) for pinned actions to show beside ⋯.
  return (
    <div className="max-w-3xl @container">
      <ListRowActionsProvider
        view={{ showActions: true, alwaysShowActions, columnClasses: [], columnStacks: [] }}
      >
        <Table {...listTableProps}>
          <Table.Header className="w-10" />
          <Table.Header>Name</Table.Header>
          <Table.Header>Status</Table.Header>
          <ListActionsHeader actionCount={2} />
          {ROWS.map((row) => (
            <ListRow
              key={row.id}
              href={`/clusters/${row.id}?tab=overview`}
              items={rowMenuItems(row.name)}
              goTo={setOpened}
              openMenu={openMenu}
              selected={selected.includes(row.id)}
              selectionActive={selecting}
              onRowSelect={() => toggle(row.id)}
              leading={
                <Table.Item className="w-10">
                  <RowSelectCheckbox
                    checked={selected.includes(row.id)}
                    label={`Select ${row.name}`}
                    onToggle={() => toggle(row.id)}
                  />
                </Table.Item>
              }
              pinnedActions={[
                {
                  key: 'logs',
                  label: 'Logs',
                  icon: <FileTextIcon />,
                  href: `/clusters/${row.id}/logs#latest`,
                },
                {
                  key: 'stop',
                  label: 'Stop',
                  icon: <StopIcon />,
                  onClick: () => {},
                  disabled: row.status === 'stopped',
                  disabledReason: 'Already stopped',
                },
              ]}
            >
              <NameCell
                icon={<span className="h-4 w-4 rounded-sm bg-(--theme-accent)" />}
                name={row.name}
                subtitle={row.subtitle}
                href={`/clusters/${row.id}?tab=overview`}
              />
              <Table.Item>
                <StatusBadge variant={row.status === 'ready' ? 'success' : 'muted'}>
                  {row.status}
                </StatusBadge>
              </Table.Item>
            </ListRow>
          ))}
        </Table>
      </ListRowActionsProvider>
      <p role="status" className="mt-3 px-4 text-xs text-(--theme-muted-text-color)">
        {opened ? `Opened ${opened}` : 'Nothing opened'}
      </p>
      {contextMenu}
    </div>
  )
}

const LONG_NAMES = [
  'quarterly-capacity-planning-and-forecasting-northeast-region-archive-tier',
  'Quarterly capacity planning and forecasting, northeast region, standard tier',
]

function LongNamesDemo() {
  return (
    <div className="max-w-md">
      <Table {...listTableProps}>
        <Table.Header>Name</Table.Header>
        <Table.Header>Status</Table.Header>
        {LONG_NAMES.map((name, i) => (
          <ListRow
            key={name}
            href={`/projects/${i}`}
            items={[]}
            goTo={() => {}}
            openMenu={() => {}}
          >
            <NameCell
              icon={<FileTextIcon />}
              name={name}
              subtitle="aws · us-east-1"
              href={`/projects/${i}`}
            />
            <Table.Item>
              <StatusBadge variant="success">ready</StatusBadge>
            </Table.Item>
          </ListRow>
        ))}
      </Table>
    </div>
  )
}

/** A name wider than its column stays on one line, and shows whole in a tooltip on hover or when
 *  the keyboard reaches the row's link. */
export const LongNames: StoryObj = {
  render: () => <LongNamesDemo />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.tab()
    await expect(canvas.getAllByRole('link')[0]).toHaveFocus()
    if (window.matchMedia('(width >= 40rem) and (pointer: fine)').matches) {
      await waitFor(() => expect(screen.getAllByText(LONG_NAMES[0] as string)).toHaveLength(2))
    }
  },
}

/** On a phone, a badge that has no room beside a long name goes whole under it. */
export const BadgeBesideALongName: StoryObj = {
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  render: () => (
    <div className="w-48">
      <Table {...listTableProps}>
        <Table.Header>Name</Table.Header>
        <ListRow href="/centers/a" items={[]} goTo={() => {}} openMenu={() => {}}>
          <NameCell
            icon={<FileTextIcon />}
            name={LONG_NAMES[0]}
            badge={<StatusLabel>Retired</StatusLabel>}
            href="/centers/a"
          />
        </ListRow>
      </Table>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const label = within(canvasElement).getByText('Retired')
    await expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth)
    if (window.matchMedia('(width < 40rem)').matches) {
      const name = within(canvasElement).getByText(LONG_NAMES[0] as string)
      await expect(label.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        name.getBoundingClientRect().bottom,
      )
    }
    await expect(label.getBoundingClientRect().right).toBeLessThanOrEqual(
      (canvasElement.querySelector('td') as HTMLElement).getBoundingClientRect().right,
    )
  },
}

/** On a phone, where nothing hovers to show a cut name's tooltip, a long name wraps in full. */
export const LongNamesOnPhone: StoryObj = {
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  render: () => <LongNamesDemo />,
  play: async ({ canvasElement }) => {
    const name = within(canvasElement).getByText(LONG_NAMES[0] as string)
    if (window.matchMedia('(width < 40rem)').matches) {
      await expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth)
    }
  },
}
