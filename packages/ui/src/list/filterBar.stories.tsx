import type { Meta, StoryObj } from '@storybook/react-vite'
import { type ReactNode, useMemo, useState } from 'react'
import { expect, screen, userEvent, within } from 'storybook/test'
import { Avatar } from '../components/Avatar'
import { buttonClasses } from '../components/buttonClasses'
import { UIProvider } from '../components/Provider'
import { StatusDot } from '../components/StatusBadge'
import { StatusLabel } from '../components/StatusLabel'
import { Table } from '../components/Table'
import type { Tone } from '../components/tone'
import {
  AgentIcon,
  CalendarIcon,
  ClusterIcon,
  FilterIcon,
  HistoryIcon,
  OrganizationIcon,
  RefreshIcon,
  TagIcon,
  UserIcon,
} from '../icons'
import { ComboboxDownload } from '../test/lazyCombobox'
import source from './filterBar.stories.tsx?raw'
import { type ActiveFilter, type FilterField, type FilterOption, toDay } from './filterModel'
import { ListFilterBar } from './ListFilterBar'
import { ListPage } from './ListPage'
import { listTableProps } from './ListTable'
import { ListToolbar } from './ListToolbar'
import { ListFilterMenu } from './ListViewControls'
import { useListSearch } from './listSearch'
import { useListView } from './listView'
import { useListFilters, useUrlFilterStore } from './useListFilters'

const meta: Meta = {
  title: 'UI/List/Filters',
  parameters: {
    layout: 'fullscreen',
    // Include the helpers and data behind these composed examples.
    docs: { source: { code: source, language: 'tsx', type: 'code' } },
  },
}
export default meta

// --- Issues ----------------------------------------------------------------

type Status = 'backlog' | 'todo' | 'started' | 'review' | 'done' | 'canceled'

interface Issue {
  id: string
  title: string
  status: Status
  priority: 'urgent' | 'high' | 'medium' | 'low'
  assignee: string | null
  labels: string[]
  project: string
  due: string | null
}

const STATUS: Record<Status, { label: string; tone: Tone }> = {
  backlog: { label: 'Backlog', tone: 'muted' },
  todo: { label: 'Todo', tone: 'default' },
  started: { label: 'In progress', tone: 'info' },
  review: { label: 'In review', tone: 'warning' },
  done: { label: 'Done', tone: 'success' },
  canceled: { label: 'Canceled', tone: 'muted' },
}

const PEOPLE = [
  { value: 'maya', label: 'Maya Okafor', group: 'People' },
  { value: 'jonas', label: 'Jonas Lindqvist', group: 'People' },
  { value: 'priya', label: 'Priya Raman', group: 'People' },
  { value: 'diego', label: 'Diego Alvarez', group: 'People' },
  { value: 'triage-agent', label: 'Triage agent', group: 'Agents' },
  { value: 'review-agent', label: 'Review agent', group: 'Agents' },
]

const LABELS = ['bug', 'feature', 'docs', 'performance', 'security', 'design']
const PROJECTS = ['Billing revamp', 'Search v2', 'Onboarding', 'Mobile web']

const TITLES = [
  'Invoice totals round the wrong way for some currencies',
  'Search results drop items with accented names',
  'Onboarding checklist forgets a dismissed step',
  'Settings page jumps when a toast appears',
  'Export to spreadsheet times out on large workspaces',
  'Due-date reminders arrive twice',
  'Keyboard shortcut sheet misses new commands',
  'Avatar initials clip in compact rows',
  'Saved view loses its sort after a reload',
  'Webhook retries ignore the backoff setting',
  'Dark theme borders too faint on panels',
  'Mention suggestions lag in long threads',
]

const today = new Date()
const dayOffset = (n: number) =>
  toDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() + n))

const ISSUES: Issue[] = TITLES.map((title, i) => ({
  id: `CORE-${120 + i}`,
  title,
  status:
    (['started', 'review', 'todo', 'backlog', 'done', 'started'] as Status[])[i % 6] ?? 'todo',
  priority: (['high', 'urgent', 'medium', 'low'] as const)[i % 4] ?? 'medium',
  assignee: i % 5 === 4 ? null : (PEOPLE[i % PEOPLE.length]?.value ?? null),
  labels: [
    ...new Set([LABELS[i % LABELS.length] ?? 'bug', ...(i % 3 === 0 ? ['performance'] : [])]),
  ],
  project: PROJECTS[i % PROJECTS.length] ?? 'Search v2',
  due: i % 4 === 3 ? null : dayOffset((i % 7) * 5 - 12),
}))

function person(value: string): FilterOption {
  const p = PEOPLE.find((x) => x.value === value)
  const agent = p?.group === 'Agents'
  return {
    value,
    label: p?.label ?? value,
    group: p?.group,
    icon: agent ? (
      <span className="flex size-4 items-center justify-center rounded-sm bg-(--theme-warning-muted) text-(--theme-warning-text)">
        <AgentIcon className="size-2.5" />
      </span>
    ) : (
      <Avatar name={p?.label ?? value} size="xs" />
    ),
  }
}

const count = (pred: (i: Issue) => boolean) => ISSUES.filter(pred).length

const ISSUE_FIELDS: FilterField<Issue>[] = [
  {
    key: 'status',
    label: 'Status',
    kind: 'enum',
    options: (Object.keys(STATUS) as Status[]).map((s) => ({
      value: s,
      label: STATUS[s].label,
      icon: <StatusDot variant={STATUS[s].tone} />,
      count: count((i) => i.status === s),
    })),
    value: (i) => i.status,
  },
  {
    key: 'assignee',
    label: 'Assignee',
    icon: <UserIcon />,
    kind: 'people',
    operators: ['is', 'isNot', 'isNotSet'],
    // Searchable as a long list of people would be: typing narrows it, Enter takes the first.
    searchable: true,
    options: PEOPLE.map((p) => person(p.value)),
    value: (i) => i.assignee,
  },
  {
    key: 'label',
    label: 'Label',
    icon: <TagIcon />,
    kind: 'enum',
    operators: ['is', 'isNot', 'includesAll'],
    options: LABELS.map((l) => ({ value: l, label: l, count: count((i) => i.labels.includes(l)) })),
    value: (i) => i.labels,
  },
  {
    key: 'priority',
    label: 'Priority',
    kind: 'enum',
    options: [
      { value: 'urgent', label: 'Urgent' },
      { value: 'high', label: 'High' },
      { value: 'medium', label: 'Medium' },
      { value: 'low', label: 'Low' },
    ],
    value: (i) => i.priority,
  },
  {
    key: 'project',
    label: 'Project',
    kind: 'enum',
    multiple: false,
    options: PROJECTS.map((p) => ({ value: p, label: p })),
    value: (i) => i.project,
  },
  {
    key: 'due',
    label: 'Due',
    icon: <CalendarIcon />,
    kind: 'date',
    operators: ['is', 'before', 'after', 'between', 'isSet', 'isNotSet'],
    value: (i) => i.due,
  },
  {
    key: 'overdue',
    label: 'Overdue',
    kind: 'boolean',
    value: (i) => i.due !== null && i.due < toDay(today) && i.status !== 'done',
  },
  {
    key: 'title',
    label: 'Title',
    kind: 'text',
    value: (i) => i.title,
  },
]

const ISSUE_LINK = '?status=started,review&assignee=maya,priya,triage-agent&label!=docs&due=-30d'

function Shell({ children, width }: { children: ReactNode; width?: number | undefined }) {
  return (
    <div className="flex justify-center bg-(--theme-app-bg) p-4" style={{ height: 640 }}>
      <div
        className="flex h-full w-full flex-col overflow-hidden rounded-xl border border-(--theme-border) bg-(--theme-panel-bg)"
        style={width ? { maxWidth: width } : undefined}
      >
        {children}
      </div>
    </div>
  )
}

/** An issue list whose filters and search text live in search params, as a host router would
 *  hold them; a plain `?label=bug` link still reads. */
function IssuesDemo({
  link,
  width,
  fields = ISSUE_FIELDS,
  searchableFields,
}: {
  link: string
  width?: number
  fields?: FilterField<Issue>[]
  searchableFields?: boolean
}) {
  const [params, setParams] = useState<Record<string, unknown>>(() =>
    Object.fromEntries(new URLSearchParams(link)),
  )
  const url = useMemo(() => ({ search: params, onChange: setParams }), [params])
  const filters = useListFilters<Issue>({
    storageKey: `story-issues-${link}`,
    fields,
    store: useUrlFilterStore(url, fields),
    remember: false,
  })
  const search = useListSearch(true, undefined, url)
  const query = search.filter.trim().toLowerCase()
  const rows = filters.apply(ISSUES).filter((issue) => issue.title.toLowerCase().includes(query))
  return (
    <Shell width={width}>
      <div className="flex h-12 shrink-0 items-center border-b border-(--theme-border) px-4 text-[16px] font-semibold">
        Issues
      </div>
      <ListPage
        total={ISSUES.length}
        matches={rows.length}
        count={{
          noun: 'issue',
          nounPlural: 'issues',
          filterActive: filters.count > 0 || query !== '',
        }}
        toolbar={
          <ListToolbar search={search} searchLabel="Search issues">
            <ListFilterMenu filters={filters} searchableFields={searchableFields} />
          </ListToolbar>
        }
        filterBar={
          <ListFilterBar
            filters={filters}
            trailing={
              filters.count > 0 && (
                <button type="button" className={buttonClasses({ variant: 'outline', size: 'sm' })}>
                  Save view
                </button>
              )
            }
          />
        }
      >
        <Table {...listTableProps}>
          <Table.Header caps={false}>Issue</Table.Header>
          <Table.Header caps={false} className="hidden @[36rem]:table-cell">
            Assignee
          </Table.Header>
          <Table.Header caps={false}>Status</Table.Header>
          {rows.map((issue) => (
            <tr key={issue.id} className="hover:theme-hover">
              <Table.Item>
                <div
                  className="flex min-w-0 items-center gap-2"
                  style={{ maxWidth: 'min(40rem, calc(100vw - 14rem))' }}
                >
                  <span className="shrink-0 font-mono text-[11px] text-(--theme-muted-text-color)">
                    {issue.id}
                  </span>
                  <span className="truncate">{issue.title}</span>
                </div>
                <div className="mt-0.5 flex gap-1">
                  {issue.labels.map((l) => (
                    <span
                      key={l}
                      className="rounded-full border border-(--theme-border) px-1.5 text-[11px] text-(--theme-muted-text-color)"
                    >
                      {l}
                    </span>
                  ))}
                </div>
              </Table.Item>
              <Table.Item className="hidden whitespace-nowrap @[36rem]:table-cell">
                {issue.assignee ? person(issue.assignee).label : '—'}
              </Table.Item>
              <Table.Item>
                <StatusLabel variant={STATUS[issue.status].tone}>
                  {STATUS[issue.status].label}
                </StatusLabel>
              </Table.Item>
            </tr>
          ))}
        </Table>
      </ListPage>
    </Shell>
  )
}

interface IssuesArgs {
  link: string
}

export const IssuesFromALink: StoryObj<IssuesArgs> = {
  args: { link: ISSUE_LINK },
  argTypes: { link: { control: 'text' } },
  render: (args) => <IssuesDemo link={args.link} />,
}

/** A link that also names search text: the list opens searched, with the search field open. */
export const IssuesFromASearchLink: StoryObj<IssuesArgs> = {
  ...IssuesFromALink,
  args: { link: '?status=todo,started,review,backlog&search=invoice' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('textbox', { name: 'Search issues' })).toHaveValue(
      'invoice',
    )
  },
}

export const IssuesDark: StoryObj<IssuesArgs> = {
  ...IssuesFromALink,
  globals: { mode: 'dark' },
}

/** A link made before conditions existed: a plain value reads as "is". */
export const IssuesFromAnOldLink: StoryObj<IssuesArgs> = {
  ...IssuesFromALink,
  args: { link: '?label=bug' },
}

export const IssuesAtPhoneWidth: StoryObj<IssuesArgs> = {
  args: {
    link: '?status=started,review,todo,backlog&assignee=maya,priya,jonas,diego&label=bug,performance,feature,design&priority=urgent,high,medium&project=Search%20v2&due>=2026-09-01&due<=2026-12-31',
  },
  render: (args) => <IssuesDemo link={args.link} width={390} />,
}

export const IssuesAtPhoneWidthDark: StoryObj<IssuesArgs> = {
  ...IssuesAtPhoneWidth,
  globals: { mode: 'dark' },
}

/** A searchable value picker, as a long list of people's, opened from its chip on a phone:
 *  view it at 390px. */
export const PeoplePickerOnPhone: StoryObj<IssuesArgs> = {
  args: { link: '?assignee=maya,priya' },
  render: (args) => <IssuesDemo link={args.link} />,
  play: async ({ canvasElement }) => {
    const chip = canvasElement.querySelector('[data-filter-chip=assignee]')
    const value = chip && within(chip as HTMLElement).getByRole('combobox')
    if (value) {
      await userEvent.click(value)
      await expect(await screen.findByRole('listbox')).toBeInTheDocument()
    }
  },
}

async function openPeoplePicker(canvasElement: HTMLElement) {
  const chip = canvasElement.querySelector<HTMLElement>('[data-filter-chip=assignee]')
  if (!chip) throw new Error('The assignee chip is missing')
  await userEvent.click(within(chip).getByRole('combobox'))
}

/** A searchable value picker opened before its list's code has downloaded: the chip's value
 *  says it is busy, and the list opens once the code arrives. */
export const PeoplePickerLoading: StoryObj<IssuesArgs> = {
  args: { link: '?assignee=maya,priya' },
  render: (args) => (
    <ComboboxDownload state="held">
      <IssuesDemo link={args.link} />
    </ComboboxDownload>
  ),
  play: ({ canvasElement }) => openPeoplePicker(canvasElement),
}

/** A searchable value picker whose list failed to download: the chip stays, and a note under it
 *  offers Retry, which loads it here. */
export const PeoplePickerFailed: StoryObj<IssuesArgs> = {
  args: { link: '?assignee=maya,priya' },
  render: (args) => (
    <ComboboxDownload state="failing">
      <IssuesDemo link={args.link} />
    </ComboboxDownload>
  ),
  play: ({ canvasElement }) => openPeoplePicker(canvasElement),
}

/** A field opens its values alongside, with no chip until a value is chosen. */
export const AddAFilter: StoryObj<IssuesArgs> = {
  args: { link: '?status=started' },
  render: (args) => <IssuesDemo link={args.link} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Filter' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Assignee' }))
    await expect(
      await screen.findByRole('menuitemcheckbox', { name: /Maya Okafor/ }),
    ).toBeInTheDocument()
  },
}

async function openFilterField(canvasElement: HTMLElement, field: string) {
  const button = canvasElement.querySelector<HTMLButtonElement>('[aria-keyshortcuts="F"]')
  if (!button) throw new Error('Filter button is missing')
  await userEvent.click(button)
  await userEvent.click(await screen.findByRole('menuitem', { name: field }))
}

export const ValuesInMenu: StoryObj<IssuesArgs> = {
  args: { link: '?status=started,review' },
  render: (args) => <IssuesDemo link={args.link} />,
  play: async ({ canvasElement }) => {
    await openFilterField(canvasElement, 'Status')
    await expect(
      await screen.findByRole('menuitemcheckbox', { name: /In progress/ }),
    ).toBeInTheDocument()
  },
}

export const ValuesInMenuDark: StoryObj<IssuesArgs> = {
  ...ValuesInMenu,
  globals: { mode: 'dark' },
}

export const ValuesInMenuOnPhone: StoryObj<IssuesArgs> = {
  ...ValuesInMenu,
  render: (args) => <IssuesDemo link={args.link} width={390} />,
}

export const SearchValuesInMenu: StoryObj<IssuesArgs> = {
  args: { link: '?assignee=maya' },
  render: (args) => <IssuesDemo link={args.link} />,
  play: async ({ canvasElement }) => {
    await openFilterField(canvasElement, 'Assignee')
    await userEvent.type(
      await screen.findByRole('searchbox', { name: 'Filter by assignee…' }),
      'Priya',
    )
  },
}

/** A searchable list's search box as it opens: empty, focused, saying what it searches. */
export const SearchBoxInMenu: StoryObj<IssuesArgs> = {
  args: { link: '' },
  render: (args) => <IssuesDemo link={args.link} />,
  play: async ({ canvasElement }) => {
    await openFilterField(canvasElement, 'Assignee')
    await expect(
      await screen.findByRole('searchbox', { name: 'Filter by assignee…' }),
    ).toHaveFocus()
  },
}

/** The field list searched, as a bar with `searchableFields` offers it. */
export const SearchFieldsInMenu: StoryObj<IssuesArgs> = {
  args: { link: '' },
  render: (args) => <IssuesDemo link={args.link} searchableFields />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Filter' }))
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Filter by…' }), 'pri')
  },
}

export const NoMatchingValuesInMenu: StoryObj<IssuesArgs> = {
  ...SearchValuesInMenu,
  args: { link: '' },
  play: async ({ canvasElement }) => {
    await openFilterField(canvasElement, 'Assignee')
    await userEvent.type(
      await screen.findByRole('searchbox', { name: 'Filter by assignee…' }),
      'Nobody',
    )
    await expect(await screen.findByText('No options found')).toBeVisible()
  },
}

const loadingFields: FilterField<Issue>[] = [
  ...ISSUE_FIELDS,
  {
    key: 'reviewer',
    label: 'Reviewer',
    kind: 'people',
    icon: <UserIcon />,
    loadOptions: () => new Promise(() => {}),
  },
]

export const LoadingValuesInMenu: StoryObj = {
  render: () => <IssuesDemo link="" fields={loadingFields} />,
  play: async ({ canvasElement }) => {
    await openFilterField(canvasElement, 'Reviewer')
  },
}

export const DateValuesInMenu: StoryObj<IssuesArgs> = {
  ...ValuesInMenu,
  args: { link: '' },
  play: async ({ canvasElement }) => {
    await openFilterField(canvasElement, 'Due')
  },
}

export const CalendarInMenu: StoryObj<IssuesArgs> = {
  ...DateValuesInMenu,
  play: async ({ canvasElement }) => {
    await openFilterField(canvasElement, 'Due')
    await userEvent.click(await screen.findByRole('button', { name: 'Custom…' }))
  },
}

const presenceFields = ISSUE_FIELDS.map((field) =>
  field.key === 'due' ? { ...field, operators: ['isSet', 'isNotSet'] as const } : field,
)

export const PresenceConditionInMenu: StoryObj = {
  render: () => <IssuesDemo link="" fields={presenceFields} />,
  play: async ({ canvasElement }) => {
    await openFilterField(canvasElement, 'Due')
  },
}

export const TextValueInMenu: StoryObj<IssuesArgs> = {
  ...ValuesInMenu,
  args: { link: '' },
  play: async ({ canvasElement }) => {
    await openFilterField(canvasElement, 'Title')
    await userEvent.type(await screen.findByRole('textbox', { name: 'Title' }), 'Search')
  },
}

export const BooleanValueInMenu: StoryObj<IssuesArgs> = {
  ...ValuesInMenu,
  args: { link: '' },
  play: async ({ canvasElement }) => {
    await openFilterField(canvasElement, 'Overdue')
  },
}

export const SingleValueInMenu: StoryObj<IssuesArgs> = {
  ...ValuesInMenu,
  args: { link: '?project=Search%20v2' },
  play: async ({ canvasElement }) => {
    await openFilterField(canvasElement, 'Project')
  },
}

// --- Resources -------------------------------------------------------------

interface Resource {
  id: string
  name: string
  kind: 'cluster' | 'bucket' | 'workspace'
  provider: 'aws' | 'gcp' | 'azure'
  region: string
  status: 'running' | 'stopped' | 'error' | 'provisioning'
  owner: string
  org: string
  created: string
}

const RES_STATUS: Record<Resource['status'], Tone> = {
  running: 'success',
  stopped: 'muted',
  error: 'error',
  provisioning: 'info',
}
const OWNERS = ['alice', 'bob', 'carmen', 'deshawn', 'qa-bot']
const ORGS = [
  { value: 'research', label: 'Research' },
  { value: 'platform', label: 'Platform' },
  { value: 'finance', label: 'Finance' },
]
const REGIONS: Record<Resource['provider'], string> = {
  aws: 'us-east-1',
  gcp: 'us-central1',
  azure: 'eastus',
}
const RESOURCES: Resource[] = [
  'gpu-trainer',
  'genomics-batch',
  'cfd-solver',
  'render-farm',
  'ml-inference',
  'dev-sandbox',
  'nightly-etl',
  'seismic-proc',
  'archive-bucket',
  'notebooks',
  'weather-sim',
  'qa-runner',
].map((name, i) => {
  const provider = (['aws', 'gcp', 'azure'] as const)[i % 3] ?? 'aws'
  return {
    id: `r${i}`,
    name,
    kind: i % 4 === 3 ? 'bucket' : i % 5 === 4 ? 'workspace' : 'cluster',
    provider,
    region: REGIONS[provider],
    status:
      (['running', 'stopped', 'error', 'running', 'provisioning'] as const)[i % 5] ?? 'running',
    owner: OWNERS[i % OWNERS.length] ?? 'alice',
    org: ORGS[i % 2]?.value ?? 'research',
    created: dayOffset(-((i * 9) % 80)),
  }
})

/** A resource list on `useListView`: facets as before plus fields with conditions, a required
 *  organization, and page defaults, so the row offers Reset rather than Clear. Filters are
 *  remembered for the reader. */
function ResourcesDemo({ width, defaults }: { width?: number; defaults: boolean }) {
  const view = useListView<Resource>({
    storageKey: `story-resources-${defaults ? 'defaults' : 'plain'}-${width ?? 'wide'}`,
    columns: [
      { key: 'name', label: 'Name', alwaysVisible: true },
      { key: 'location', label: 'Location' },
      { key: 'status', label: 'Status' },
      { key: 'owner', label: 'Owner' },
    ],
    facets: [
      {
        key: 'status',
        label: 'Status',
        options: (Object.keys(RES_STATUS) as Resource['status'][]).map((s) => ({
          value: s,
          label: s[0]?.toUpperCase() + s.slice(1),
          icon: <StatusDot variant={RES_STATUS[s]} />,
        })),
        matches: (row, selected) => selected.includes(row.status),
      },
      {
        key: 'provider',
        label: 'Provider',
        options: [
          { value: 'aws', label: 'AWS' },
          { value: 'gcp', label: 'Google Cloud' },
          { value: 'azure', label: 'Azure' },
        ],
        matches: (row, selected) => selected.includes(row.provider),
      },
    ],
    filterFields: [
      {
        key: 'org',
        label: 'Organization',
        icon: <OrganizationIcon />,
        kind: 'enum',
        multiple: false,
        required: defaults,
        options: ORGS,
        value: (r) => r.org,
      },
      {
        key: 'owner',
        label: 'Owner',
        icon: <UserIcon />,
        kind: 'people',
        options: OWNERS.map((o) => ({ value: o, label: o, icon: <Avatar name={o} size="xs" /> })),
        value: (r) => r.owner,
      },
      {
        key: 'kind',
        label: 'Type',
        icon: <ClusterIcon />,
        kind: 'enum',
        options: [
          { value: 'cluster', label: 'Cluster' },
          { value: 'bucket', label: 'Bucket' },
          { value: 'workspace', label: 'Workspace' },
        ],
        value: (r) => r.kind,
      },
      {
        key: 'created',
        label: 'Created',
        icon: <CalendarIcon />,
        kind: 'date',
        value: (r) => r.created,
      },
    ],
    defaultFilters: defaults
      ? [
          { field: 'org', op: 'is', values: ['research'] },
          { field: 'status', op: 'isNot', values: ['stopped'] },
          { field: 'created', op: 'is', values: ['-90d'] },
        ]
      : [
          { field: 'status', op: 'is', values: ['running', 'error'] },
          { field: 'owner', op: 'is', values: ['alice', 'carmen', 'qa-bot'] },
        ],
  })
  const rows = view.applyFilters(RESOURCES)
  return (
    <Shell width={width}>
      <div className="flex h-12 shrink-0 items-center border-b border-(--theme-border) px-4 text-[16px] font-semibold">
        Resources
      </div>
      <ListPage
        view={view}
        total={RESOURCES.length}
        matches={rows.length}
        count={{ noun: 'resource', nounPlural: 'resources' }}
        toolbar={<ListToolbar view={view} />}
      >
        <Table {...listTableProps}>
          <Table.Header caps={false}>Name</Table.Header>
          <Table.Header caps={false} className="hidden @[36rem]:table-cell">
            Location
          </Table.Header>
          <Table.Header caps={false}>Status</Table.Header>
          <Table.Header caps={false} className="hidden @[36rem]:table-cell">
            Owner
          </Table.Header>
          {rows.map((r) => (
            <tr key={r.id} className="hover:theme-hover">
              <Table.Item>
                <div className="font-medium">{r.name}</div>
                <div className="text-[12px] text-(--theme-muted-text-color)">{r.kind}</div>
              </Table.Item>
              <Table.Item className="hidden @[36rem]:table-cell">
                {r.provider} · {r.region}
              </Table.Item>
              <Table.Item>
                <StatusLabel variant={RES_STATUS[r.status]} off={r.status === 'stopped'}>
                  {r.status[0]?.toUpperCase() + r.status.slice(1)}
                </StatusLabel>
              </Table.Item>
              <Table.Item className="hidden @[36rem]:table-cell">{r.owner}</Table.Item>
            </tr>
          ))}
        </Table>
      </ListPage>
    </Shell>
  )
}

interface ResourcesArgs {
  defaults: boolean
}

export const Resources: StoryObj<ResourcesArgs> = {
  args: { defaults: false },
  render: (args) => <ResourcesDemo defaults={args.defaults} />,
}

export const ResourcesDark: StoryObj<ResourcesArgs> = {
  ...Resources,
  globals: { mode: 'dark' },
}

/** Page defaults: a required Organization chip without a remove button, and Reset showing
 *  once the filters differ from the defaults. */
export const ResourcesWithDefaults: StoryObj<ResourcesArgs> = {
  ...Resources,
  args: { defaults: true },
}

export const ResourcesAtPhoneWidth: StoryObj<ResourcesArgs> = {
  args: { defaults: true },
  render: (args) => <ResourcesDemo defaults={args.defaults} width={390} />,
}

/** A required field with nothing chosen reads a muted "Any" and has no remove button. */
function RequiredDemo() {
  const filters = useListFilters<Resource>({
    storageKey: 'story-required',
    fields: [
      {
        key: 'org',
        label: 'Organization',
        icon: <OrganizationIcon />,
        kind: 'enum',
        multiple: false,
        required: true,
        options: ORGS,
      },
      {
        key: 'provider',
        label: 'Provider',
        kind: 'enum',
        pinned: true,
        options: [
          { value: 'aws', label: 'AWS' },
          { value: 'gcp', label: 'Google Cloud' },
        ],
      },
    ],
    remember: false,
  })
  return (
    <div className="bg-(--theme-app-bg) p-4">
      <ListFilterBar filters={filters} />
    </div>
  )
}

export const RequiredAndPinned: StoryObj = {
  render: () => <RequiredDemo />,
}

// A host that words the condition by a plural rule: "one" for a single value, "other" for many.
const PLURAL_CONDITIONS = {
  filters: {
    operator: (op: string, n: number) =>
      op === 'is' ? (n === 1 ? 'is' : 'is any of') : op === 'isNot' ? 'is not' : op,
  },
}

function WordedByCountDemo() {
  const filters = useListFilters<Resource>({
    storageKey: 'story-worded-by-count',
    fields: [
      {
        key: 'org',
        label: 'Organization',
        icon: <OrganizationIcon />,
        kind: 'enum',
        multiple: false,
        options: ORGS,
      },
      {
        key: 'provider',
        label: 'Provider',
        kind: 'enum',
        options: [
          { value: 'aws', label: 'AWS' },
          { value: 'gcp', label: 'Google Cloud' },
        ],
      },
    ],
    defaultFilters: [{ field: 'provider', op: 'is', values: ['aws', 'gcp'] }],
    remember: false,
  })
  return (
    <UIProvider strings={PLURAL_CONDITIONS}>
      <div className="bg-(--theme-app-bg) p-4">
        <ListFilterBar filters={filters} />
      </div>
    </UIProvider>
  )
}

/** Under host strings that word the condition by count, as a plural rule does, a field of one
 *  value reads "is" just added, with nothing chosen yet, and only a field of many reads "is any of" once
 *  more than one is chosen. */
export const ConditionWordedByCount: StoryObj = {
  render: () => <WordedByCountDemo />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Added from the menu, with nothing chosen yet.
    await userEvent.click(canvas.getByRole('button', { name: 'Filter' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Organization' }))
    await userEvent.keyboard('{Escape}')
    const org = await canvas.findByRole('group', { name: /^Organization/ })
    await expect(within(org).getByText('is')).toBeInTheDocument()
    const provider = canvas.getByRole('group', { name: /^Provider/ })
    await expect(within(provider).getByText('is any of')).toBeInTheDocument()
  },
}

// --- Quick filters ---------------------------------------------------------

type JobState = 'running' | 'pending' | 'completed' | 'failed' | 'cancelled'

interface Job {
  id: string
  name: string
  state: JobState
  partition: string
  user: string
  submitted: string
  overBudget: boolean
}

const JOB_STATE: Record<JobState, { label: string; tone: Tone }> = {
  running: { label: 'Running', tone: 'info' },
  pending: { label: 'Pending', tone: 'warning' },
  completed: { label: 'Completed', tone: 'success' },
  failed: { label: 'Failed', tone: 'error' },
  cancelled: { label: 'Canceled', tone: 'muted' },
}

const JOB_NAMES = [
  'wrf-forecast',
  'bwa-align',
  'lammps-md',
  'openfoam-cavity',
  'pytorch-ddp',
  'gromacs-npt',
  'blast-search',
  'cp2k-relax',
  'hpl-bench',
  'nwchem-opt',
  'star-index',
  'vasp-scf',
  'paraview-batch',
  'namd-equil',
]

const JOBS: Job[] = JOB_NAMES.map((name, i) => ({
  id: String(48210 + i),
  name,
  state: (
    ['running', 'pending', 'running', 'completed', 'failed', 'running', 'cancelled'] as const
  )[i % 7] as JobState,
  partition: (['compute', 'gpu', 'highmem'] as const)[i % 3] ?? 'compute',
  user: OWNERS[i % OWNERS.length] ?? 'alice',
  submitted: dayOffset(-((i * 23) % 400)),
  overBudget: i % 4 === 2,
}))

/** A job list whose states also show as toggles with how many jobs are in each, beside a
 *  suggested "Over budget" toggle in the warning tone. The toggles and the chips set the same
 *  filters. Its Submitted field offers presets of its own. */
function QuickFiltersDemo({ width }: { width?: number }) {
  const counts = useMemo(() => {
    const out: Record<string, number> = {}
    for (const job of JOBS) {
      out[job.state] = (out[job.state] ?? 0) + 1
    }
    return out
  }, [])
  const view = useListView<Job>({
    storageKey: `story-quick-${width ?? 'wide'}`,
    columns: [
      { key: 'name', label: 'Job', alwaysVisible: true },
      { key: 'partition', label: 'Partition' },
      { key: 'state', label: 'State' },
    ],
    facets: [
      {
        key: 'state',
        label: 'State',
        options: (Object.keys(JOB_STATE) as JobState[]).map((s) => ({
          value: s,
          label: JOB_STATE[s].label,
          icon: <StatusDot variant={JOB_STATE[s].tone} size={8} />,
        })),
        matches: (row, selected) => selected.includes(row.state),
      },
      {
        key: 'partition',
        label: 'Partition',
        options: ['compute', 'gpu', 'highmem'].map((p) => ({ value: p, label: p })),
        matches: (row, selected) => selected.includes(row.partition),
      },
    ],
    filterFields: [
      {
        key: 'overBudget',
        label: 'Over budget',
        kind: 'boolean',
        value: (r) => r.overBudget,
      },
      {
        key: 'submitted',
        label: 'Submitted',
        icon: <CalendarIcon />,
        kind: 'date',
        presets: ['-24h', '-7d', '-30d', '-365d', 'year', 'all'],
        value: (r) => r.submitted,
      },
    ],
    quickFilters: [
      { field: 'state', counts, all: { count: JOBS.length }, multiple: false },
      {
        field: 'overBudget',
        counts: { true: JOBS.filter((j) => j.overBudget).length },
        tone: 'warning',
      },
    ],
    defaultFilters: [{ field: 'submitted', op: 'is', values: ['-365d'] }],
  })
  const rows = view.applyFilters(JOBS)
  return (
    <Shell width={width}>
      <div className="flex h-12 shrink-0 items-center border-b border-(--theme-border) px-4 text-[16px] font-semibold">
        Jobs
      </div>
      <ListPage
        view={view}
        total={JOBS.length}
        matches={rows.length}
        count={{ noun: 'job', nounPlural: 'jobs' }}
        toolbar={<ListToolbar view={view} />}
      >
        <Table {...listTableProps}>
          <Table.Header caps={false}>Job</Table.Header>
          <Table.Header caps={false} className="hidden @[36rem]:table-cell">
            Partition
          </Table.Header>
          <Table.Header caps={false}>State</Table.Header>
          {rows.map((r) => (
            <tr key={r.id} className="hover:theme-hover">
              <Table.Item>
                <div className="font-medium">{r.name}</div>
                <div className="text-[12px] text-(--theme-muted-text-color)">
                  {r.id} · {r.user}
                </div>
              </Table.Item>
              <Table.Item className="hidden @[36rem]:table-cell">{r.partition}</Table.Item>
              <Table.Item>
                <StatusLabel variant={JOB_STATE[r.state].tone}>
                  {JOB_STATE[r.state].label}
                </StatusLabel>
              </Table.Item>
            </tr>
          ))}
        </Table>
      </ListPage>
    </Shell>
  )
}

export const QuickFilters: StoryObj = {
  render: () => <QuickFiltersDemo />,
}

export const QuickFiltersDark: StoryObj = {
  ...QuickFilters,
  globals: { mode: 'dark' },
}

/** At phone width the state toggles keep to one line, the pressed one always shown, and
 *  "+n more" opens the rest in the filters sheet. */
export const QuickFiltersAtPhoneWidth: StoryObj = {
  render: () => <QuickFiltersDemo width={390} />,
}

export const QuickFiltersAtPhoneWidthDark: StoryObj = {
  ...QuickFiltersAtPhoneWidth,
  globals: { mode: 'dark' },
}

// --- A bar sharing its line ---------------------------------------------------

const QUEUE_FIELDS: FilterField[] = [
  {
    key: 'state',
    label: 'State',
    kind: 'enum',
    operators: ['is'],
    options: (['discarded', 'retryable', 'running'] as const).map((s) => ({
      value: s,
      label: { discarded: 'Discarded', retryable: 'Retrying', running: 'Running' }[s],
      icon: (
        <StatusDot
          variant={s === 'discarded' ? 'error' : s === 'retryable' ? 'warning' : 'info'}
          size={8}
        />
      ),
    })),
  },
  {
    key: 'queue',
    label: 'Queue',
    kind: 'enum',
    operators: ['is'],
    multiple: false,
    options: ['cluster-provisioning', 'notifications'].map((q) => ({ value: q, label: q })),
  },
]

/** A filter bar beside a toolbar's buttons, as a page's header holds it, with a pressed state
 *  and a queue chip that leave no room for "+n more" or Clear on their lines on a phone. */
function SharedLineDemo({ width }: { width?: number }) {
  const [active, setActive] = useState<ActiveFilter[]>([
    { field: 'state', op: 'is', values: ['running'] },
    { field: 'queue', op: 'is', values: ['cluster-provisioning'] },
  ])
  const filters = useListFilters({
    storageKey: `story-shared-line-${width ?? 'wide'}`,
    fields: QUEUE_FIELDS,
    remember: false,
    store: { value: active, onChange: setActive },
    quick: [{ field: 'state', counts: { retryable: 1, running: 2 } }],
  })
  return (
    <Shell width={width}>
      <div className="flex h-12 shrink-0 items-center border-b border-(--theme-border) px-4 text-[16px] font-semibold">
        Background jobs
      </div>
      <div className="flex items-start gap-2 px-4">
        <ListFilterBar filters={filters} className="min-w-0 flex-1" />
        <div className="flex shrink-0 items-center gap-1.5 py-1.5">
          <button
            type="button"
            aria-label="Refresh"
            className={buttonClasses({ variant: 'outline', size: 'sm', iconOnly: true })}
          >
            <RefreshIcon aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Filter"
            className={buttonClasses({ variant: 'outline', size: 'sm', iconOnly: true })}
          >
            <FilterIcon aria-hidden="true" />
          </button>
        </div>
      </div>
    </Shell>
  )
}

export const SharedLine: StoryObj = {
  render: () => <SharedLineDemo />,
}

/** At phone width the toggles give way down to the pressed one; Clear stays on the bar. */
export const SharedLineAtPhoneWidth: StoryObj = {
  render: () => <SharedLineDemo width={390} />,
}

export const SharedLineAtPhoneWidthDark: StoryObj = {
  ...SharedLineAtPhoneWidth,
  globals: { mode: 'dark' },
}

// --- An audit log's filters beside their menu ----------------------------------

const AUDIT_FIELDS: FilterField[] = [
  {
    key: 'actor',
    label: 'Actor',
    icon: <UserIcon />,
    kind: 'people',
    multiple: false,
    operators: ['is'],
    options: [
      { value: 'user:*', label: 'Any person' },
      { value: 'agent:*', label: 'Any agent' },
      ...['Maya Chen', 'Jonas Weber'].map((name) => ({
        value: `user:${name.split(' ')[0]?.toLowerCase()}`,
        label: name,
        group: 'People',
        icon: <Avatar name={name} size="xs" decorative />,
      })),
    ],
  },
  {
    key: 'type',
    label: 'Activity',
    icon: <HistoryIcon />,
    kind: 'enum',
    multiple: false,
    operators: ['is'],
    options: ['Issues', 'Docs', 'Members', 'Settings'].map((g) => ({ value: g, label: g })),
  },
  { key: 'date', label: 'Date', icon: <CalendarIcon />, kind: 'date' },
]

type AuditChips = 'none' | 'one' | 'wrapped'

const AUDIT_ACTIVE: Record<AuditChips, ActiveFilter[]> = {
  none: [],
  one: [{ field: 'date', op: 'is', values: ['-24h'] }],
  wrapped: [
    { field: 'actor', op: 'is', values: ['user:maya'] },
    { field: 'type', op: 'is', values: ['Settings'] },
    { field: 'date', op: 'is', values: ['-24h'] },
  ],
}

/** An audit log's filters as a settings page lays them out: the chips, and the filter menu at
 *  the end of their first line. */
function AuditLogDemo({ chips }: { chips: AuditChips }) {
  const [active, setActive] = useState<ActiveFilter[]>(AUDIT_ACTIVE[chips])
  const filters = useListFilters({
    storageKey: `story-audit-${chips}`,
    fields: AUDIT_FIELDS,
    remember: false,
    store: { value: active, onChange: setActive },
  })
  return (
    <div className="bg-(--theme-app-bg) p-4">
      {/* The menu goes in the bar's `end`, which centers it on the chips' first line, and on
          the row's own line while no chip shows. */}
      <ListFilterBar
        filters={filters}
        end={<ListFilterMenu filters={filters} />}
        className="mb-2"
      />
      <div className="panel h-40" />
    </div>
  )
}

/** An audit log's filters: a chip per filter, "+" and Clear, and the filter menu at the
 *  row's end, its dot saying a filter is on. The menu sits centered on the chips' first line,
 *  with one chip, with none, and with chips that wrap to two lines. */
export const BesideTheFilterMenu: StoryObj<{ chips: AuditChips }> = {
  args: { chips: 'one' },
  argTypes: { chips: { control: 'inline-radio', options: ['none', 'one', 'wrapped'] } },
  render: ({ chips }) => <AuditLogDemo key={chips} chips={chips} />,
  play: async ({ canvasElement, args }) => {
    const center = (el: Element) => {
      const r = el.getBoundingClientRect()
      return (r.top + r.bottom) / 2
    }
    // The filter menu's button, which F presses.
    const menu = canvasElement.querySelector(
      '[aria-keyshortcuts="F"], [aria-keyshortcuts="f"]',
    ) as HTMLElement
    await expect(menu).toBeVisible()
    const chip = canvasElement.querySelector('[data-filter-chip]')
    if (args.chips !== 'none' && chip) {
      // On the first line's center, whether the chips take one line or wrap to two.
      await expect(Math.abs(center(menu) - center(chip))).toBeLessThan(1)
    }
    // The bar's margin keeps the panel 8px below the row, with chips or without.
    const panel = canvasElement.querySelector('.panel') as HTMLElement
    const row = panel.previousElementSibling as HTMLElement
    await expect(panel.getBoundingClientRect().top - row.getBoundingClientRect().bottom).toBe(8)
  },
}

// --- Required chips on a narrow row -----------------------------------------

const DASHBOARD_FIELDS: FilterField[] = [
  {
    key: 'org',
    label: 'Organization',
    icon: <OrganizationIcon />,
    kind: 'enum',
    multiple: false,
    required: true,
    options: ORGS,
  },
  {
    key: 'time',
    label: 'Time',
    icon: <CalendarIcon />,
    kind: 'date',
    required: true,
    presets: ['-1d', '-7d', '-30d', 'month'],
  },
  {
    key: 'group',
    label: 'Group',
    kind: 'enum',
    multiple: false,
    pinned: true,
    options: ['hpc-team', 'cfd-lab'].map((g) => ({ value: g, label: g })),
  },
  {
    key: 'user',
    label: 'User',
    icon: <UserIcon />,
    kind: 'enum',
    multiple: false,
    options: ['maya', 'jonas'].map((u) => ({ value: u, label: u })),
  },
  {
    key: 'csp',
    label: 'CSP',
    kind: 'enum',
    multiple: false,
    options: ['AWS', 'GCP'].map((c) => ({ value: c, label: c })),
  },
]

/** A cost dashboard's filters: required Organization and Time, a pinned Group, then two more. */
function RequiredOnPhoneDemo({ width }: { width?: number }) {
  const [active, setActive] = useState<ActiveFilter[]>([
    { field: 'org', op: 'is', values: [ORGS[0]?.value ?? ''] },
    { field: 'time', op: 'is', values: ['-30d'] },
    { field: 'group', op: 'is', values: ['hpc-team'] },
    { field: 'user', op: 'is', values: ['maya'] },
    { field: 'csp', op: 'is', values: ['AWS'] },
  ])
  const filters = useListFilters({
    storageKey: `story-required-phone-${width ?? 'wide'}`,
    fields: DASHBOARD_FIELDS,
    remember: false,
    store: { value: active, onChange: setActive },
  })
  return (
    <Shell width={width}>
      <div className="flex h-12 shrink-0 items-center border-b border-(--theme-border) px-4 text-[16px] font-semibold">
        Cost
      </div>
      <div className="px-4">
        <ListFilterBar filters={filters} />
      </div>
    </Shell>
  )
}

export const RequiredChipsOnARow: StoryObj = {
  render: () => <RequiredOnPhoneDemo />,
}

/** At phone width the required and pinned chips always show; the others give way to
 *  "+n filters". */
export const RequiredChipsAtPhoneWidth: StoryObj = {
  render: () => <RequiredOnPhoneDemo width={390} />,
}

export const RequiredChipsAtPhoneWidthDark: StoryObj = {
  ...RequiredChipsAtPhoneWidth,
  globals: { mode: 'dark' },
}

function FilterBarActionsDemo({ showSave, width }: { showSave: boolean; width?: number }) {
  const [active, setActive] = useState<ActiveFilter[]>([
    { field: 'status', op: 'is', values: ['started'] },
    { field: 'assignee', op: 'is', values: ['maya'] },
  ])
  const filters = useListFilters({
    storageKey: 'story-filter-actions',
    fields: ISSUE_FIELDS,
    remember: false,
    store: { value: active, onChange: setActive },
  })
  return (
    <div className="bg-(--theme-app-bg) p-4">
      <div style={width ? { maxWidth: width } : undefined}>
        <ListFilterBar
          filters={filters}
          trailing={
            showSave && (
              <button type="button" className={buttonClasses({ variant: 'outline', size: 'sm' })}>
                Save view
              </button>
            )
          }
        />
      </div>
    </div>
  )
}

export const SavedViewActions: StoryObj<{ showSave: boolean }> = {
  args: { showSave: true },
  argTypes: { showSave: { control: 'boolean' } },
  render: (args) => <FilterBarActionsDemo {...args} />,
}

export const FilterActionsWithoutSave: StoryObj<{ showSave: boolean }> = {
  ...SavedViewActions,
  args: { showSave: false },
}

export const SavedViewActionsAtPhoneWidth: StoryObj<{ showSave: boolean }> = {
  ...SavedViewActions,
  render: (args) => <FilterBarActionsDemo {...args} width={390} />,
}
