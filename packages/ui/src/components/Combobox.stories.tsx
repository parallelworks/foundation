import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, screen, userEvent, within } from 'storybook/test'
import { CloudIcon, ClusterIcon, NodeIcon } from '../icons'
import { Autocomplete, Combobox, type ComboboxGroup, type ComboboxItem } from './Combobox'
import { LazyCombobox, LazyComboboxStandIn } from './LazyCombobox'

interface FieldArgs {
  disabled: boolean
  invalid: boolean
  placeholder: string
}

const meta: Meta<FieldArgs> = {
  title: 'UI/Combobox',
  args: { disabled: false, invalid: false, placeholder: 'Pick one' },
  decorators: [(Story) => <div className="max-w-sm">{Story()}</div>],
}
export default meta

const sizes = [
  { label: 'Small', value: 'small', description: '2 vCPU, 8 GB' },
  { label: 'Medium', value: 'medium', description: '4 vCPU, 16 GB' },
  { label: 'Large', value: 'large', description: '8 vCPU, 32 GB', disabled: true },
]

function SingleDemo({ disabled, invalid, placeholder }: FieldArgs) {
  const [value, setValue] = useState<string | null>(null)
  return (
    <Combobox
      aria-label="Instance size"
      items={sizes}
      value={value}
      onValueChange={setValue}
      disabled={disabled}
      aria-invalid={invalid}
      placeholder={placeholder}
    />
  )
}

export const Single: StoryObj<FieldArgs> = {
  render: (args) => <SingleDemo {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Show options' }))
    await userEvent.click(await screen.findByRole('option', { name: /Medium/ }))
    await expect(canvas.getByRole('combobox', { name: 'Instance size' })).toHaveValue('Medium')
  },
}

const people: ComboboxItem[] = [
  { label: 'Avery Chen', value: 'avery', keywords: 'octo-avery' },
  { label: 'Sam Okafor', value: 'sam', keywords: 'okafordev' },
  { label: 'Priya Nair', value: 'priya' },
]

function KeywordsDemo({ disabled, invalid, placeholder }: FieldArgs) {
  const [value, setValue] = useState<string | null>(null)
  return (
    <Combobox
      aria-label="Reviewer"
      items={people}
      value={value}
      onValueChange={setValue}
      disabled={disabled}
      aria-invalid={invalid}
      placeholder={placeholder}
    />
  )
}

export const Keywords: StoryObj<FieldArgs> = {
  render: (args) => <KeywordsDemo {...args} />,
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('combobox', { name: 'Reviewer' })
    await userEvent.click(field)
    await userEvent.type(field, 'okafordev')
    const options = await screen.findAllByRole('option')
    await expect(options.map((option) => option.textContent)).toEqual(['Sam Okafor'])
  },
}

function RefreshingItemsDemo(args: FieldArgs) {
  const [query, setQuery] = useState('')
  const [value, setValue] = useState('medium')
  return (
    <div className="space-y-3">
      <Combobox
        aria-label="Instance size"
        items={sizes.map((item) => ({ ...item, icon: <CloudIcon /> }))}
        value={value}
        onValueChange={(next) => {
          if (next) setValue(next)
        }}
        onQueryChange={setQuery}
        disabled={args.disabled}
        aria-invalid={args.invalid}
        placeholder={args.placeholder}
      />
      <p>Search: {query || '(empty)'}</p>
    </div>
  )
}

export const RefreshingItems: StoryObj<FieldArgs> = {
  render: (args) => <RefreshingItemsDemo {...args} />,
  play: async ({ canvasElement, args }) => {
    if (args.disabled) return
    const input = within(canvasElement).getByRole('combobox', { name: 'Instance size' })
    await userEvent.click(input)
    await userEvent.keyboard('{End}{Backspace}{Backspace}')
    await expect(input).toHaveValue('Medi')
    await userEvent.clear(input)
    await userEvent.keyboard('{Backspace}{Backspace}')
    await expect(input).toHaveValue('')
  },
}

const clusters: ComboboxGroup<{ id: string }>[] = ['alpha', 'beta'].map((name) => ({
  label: name,
  items: [
    { label: 'Login node', value: { id: `login:${name}` }, icon: <NodeIcon /> },
    ...[0, 1, 2].map((i) => ({
      label: `${name}-environment-with-a-long-descriptive-name-${i}`,
      value: { id: `env:${name}:${i}` },
      icon: <CloudIcon />,
    })),
  ],
}))

function GroupedDemo(args: FieldArgs) {
  const [value, setValue] = useState<{ id: string } | null>({ id: 'login:beta' })
  return (
    <Combobox
      aria-label="Cluster"
      items={clusters}
      value={value}
      onValueChange={setValue}
      disabled={args.disabled}
      aria-invalid={args.invalid}
      placeholder={args.placeholder}
    />
  )
}

/** Headings, icons, object values and labels that truncate; typing a heading finds its items. */
export const Grouped: StoryObj<FieldArgs> = {
  render: (args) => <GroupedDemo {...args} />,
}

const presets: ComboboxGroup[] = [
  { label: 'My presets', items: [{ label: 'my-config', value: 'my-config' }] },
  { label: 'Built-in presets', items: [{ label: 'config_1', value: 'config_1' }] },
]

function ShortGroupsDemo(args: FieldArgs) {
  const [value, setValue] = useState<string | null>(null)
  return (
    <Combobox
      aria-label="Preset"
      items={presets}
      value={value}
      onValueChange={setValue}
      disabled={args.disabled}
      aria-invalid={args.invalid}
      placeholder={args.placeholder}
    />
  )
}

const LONG_LABEL = 'Quarterly capacity planning and forecasting, northeast region, archive tier'

/** On a phone, where nothing hovers to show a cut label's tooltip, a long label wraps in full. */
export const LongLabelsOnPhone: StoryObj<FieldArgs> = {
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  render: (args) => (
    <Combobox
      aria-label="Queue"
      items={[
        { label: LONG_LABEL, value: 'archive', description: 'Runs overnight' },
        { label: LONG_LABEL.replace('archive', 'standard'), value: 'standard' },
      ]}
      placeholder={args.placeholder}
    />
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('combobox', { name: 'Queue' }))
    const label = await screen.findByText(LONG_LABEL)
    if (window.matchMedia('(width < 40rem)').matches) {
      await expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth)
    }
  },
}

/** The last row highlighted: it sits in the same gutter at the panel's bottom as at its sides. */
export const LastItemHighlighted: StoryObj<FieldArgs> = {
  args: { placeholder: 'Load a preset' },
  render: (args) => <ShortGroupsDemo {...args} />,
  play: async ({ canvasElement, args }) => {
    if (args.disabled) {
      return
    }
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Show options' }))
    const last = await screen.findByRole('option', { name: 'config_1' })
    await userEvent.hover(last)
    await expect(last).toHaveAttribute('data-highlighted')
  },
}

// Every cluster item is an object, so they read back without narrowing.
const clusterItems = clusters.flatMap((g) => g.items) as ComboboxItem<{ id: string }>[]

function ButtonTriggerDemo(args: FieldArgs) {
  const [value, setValue] = useState<{ id: string } | null>(null)
  const chosen = clusterItems.find((item) => item.value.id === value?.id)
  return (
    <Combobox
      aria-label="Cluster"
      items={clusters}
      value={value}
      onValueChange={setValue}
      disabled={args.disabled}
      placeholder={args.placeholder}
      triggerTooltip="Where the session runs"
      trigger={
        <button
          type="button"
          className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-md border border-(--theme-border) px-2 text-xs font-medium"
        >
          <span className="truncate">{chosen?.label ?? 'Cluster'}</span>
        </button>
      }
    />
  )
}

/** A compact button opens the list, with the search input inside the popup. */
export const ButtonTrigger: StoryObj<FieldArgs> = {
  render: (args) => <ButtonTriggerDemo {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Named by its label and then what it holds.
    await userEvent.click(canvas.getByRole('combobox', { name: /^Cluster/ }))
    await userEvent.type(await screen.findByPlaceholderText('Pick one'), 'beta')
    await userEvent.click(await screen.findByRole('option', { name: /beta-environment.*-1/ }))
    await expect(
      canvas.getByRole('combobox', {
        name: 'Cluster beta-environment-with-a-long-descriptive-name-1',
      }),
    ).toHaveTextContent('beta-environment-with-a-long-descriptive-name-1')
  },
}

/** Opened with little room, such as a phone on its side: the search input stays on screen and the list scrolls below it. */
export const ButtonTriggerLittleRoom: StoryObj<FieldArgs> = {
  render: (args) => (
    <div className="fixed bottom-4 left-4">
      <ButtonTriggerDemo {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('combobox', { name: /^Cluster/ }))
    const search = await screen.findByPlaceholderText('Pick one')
    await expect(search.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
  },
}

const sessions: ComboboxGroup[] = [
  {
    label: 'alpha',
    icon: <ClusterIcon />,
    description: 'Shared by bob',
    items: [
      { label: 'Large', value: 'alpha/large' },
      { label: 'Small', value: 'alpha/small' },
    ],
  },
  { label: 'beta', icon: <ClusterIcon />, description: 'Connecting…', items: [] },
  { label: 'gamma', icon: <CloudIcon />, description: 'Not responding', items: [] },
  { label: 'delta', icon: <CloudIcon />, items: [{ label: 'Medium', value: 'delta/medium' }] },
]

function GroupHeadingsDemo(args: FieldArgs) {
  const [value, setValue] = useState<string | null>(null)
  return (
    <Combobox
      aria-label="Model"
      items={sessions}
      value={value}
      onValueChange={setValue}
      disabled={args.disabled}
      placeholder={args.placeholder}
      trigger={
        <button
          type="button"
          className="inline-flex h-7 items-center rounded-md border border-(--theme-border) px-2 text-xs font-medium"
        >
          {value ?? 'Model'}
        </button>
      }
    />
  )
}

/** Headings with an icon and a description; groups with no items report only a status, and a search finds them by name. */
export const GroupHeadings: StoryObj<FieldArgs> = {
  render: (args) => <GroupHeadingsDemo {...args} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('combobox', { name: 'Model' }))
    await expect(await screen.findByText('· Not responding')).toBeInTheDocument()
    await userEvent.type(screen.getByPlaceholderText('Pick one'), 'gamma')
    await expect(screen.queryAllByRole('option')).toHaveLength(0)
    await expect(screen.getByText('gamma')).toBeInTheDocument()
  },
}

const chipTrigger = (label: string) => (
  <button
    type="button"
    className="inline-flex h-7 items-center rounded-md border border-(--theme-border) px-2 text-xs font-medium"
  >
    {label}
  </button>
)

function OnDemandDemo(args: FieldArgs) {
  const [value, setValue] = useState<string | null>('alpha/large')
  return (
    <LazyCombobox
      aria-label="Model"
      items={sessions}
      value={value}
      onValueChange={setValue}
      disabled={args.disabled}
      placeholder={args.placeholder}
      trigger={chipTrigger(value ?? 'Model')}
    />
  )
}

/** A button's picker whose list loads apart from the page: the button draws at once, and the
 *  list's code downloads once the page is idle, as the pointer or focus reaches it, or as it
 *  opens. */
export const OnDemand: StoryObj<FieldArgs> = {
  render: (args) => <OnDemandDemo {...args} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('combobox', { name: /^Model/ }))
    await expect(await screen.findByRole('listbox')).toBeInTheDocument()
    await expect(screen.getByPlaceholderText('Pick one')).toHaveFocus()
  },
}

/** Opened before its list has downloaded: the button says it is busy until the list opens. */
export const OnDemandLoading: StoryObj<FieldArgs> = {
  render: (args) => (
    <LazyComboboxStandIn
      aria-label="Model"
      items={sessions}
      value="alpha/large"
      placeholder={args.placeholder}
      trigger={chipTrigger('alpha/large')}
      waiting
      failed={false}
    />
  ),
}

/** The list failed to download: the button stays, and a note under it offers Retry. */
export const OnDemandFailed: StoryObj<FieldArgs> = {
  render: (args) => (
    <LazyComboboxStandIn
      aria-label="Model"
      items={sessions}
      value="alpha/large"
      placeholder={args.placeholder}
      trigger={chipTrigger('alpha/large')}
      waiting={false}
      failed
    />
  ),
}

const cycles: ComboboxGroup[] = [
  {
    label: 'Past',
    items: [
      { label: 'Cycle 4', value: '4', hint: 'Sep 28 – Oct 11' },
      { label: 'Cycle 5: Runner hardening', value: '5', hint: 'Oct 12 – 25' },
    ],
  },
  {
    label: 'Current',
    items: [{ label: 'Cycle 1: Embedded polish', value: '1', hint: 'Nov 9 – 22' }],
  },
  {
    label: 'Upcoming',
    items: [
      { label: 'Cycle 2', value: '2', hint: 'Nov 23 – Dec 6' },
      { label: 'Cycle 3', value: '3', hint: 'Dec 7 – 20' },
    ],
  },
]

function HintsDemo(args: FieldArgs) {
  const [value, setValue] = useState<string | null>('1')
  return (
    <Combobox
      aria-label="Switch cycle"
      placeholder="Find a cycle"
      items={cycles}
      value={value}
      onValueChange={setValue}
      disabled={args.disabled}
      trigger={
        <button
          type="button"
          className="inline-flex h-7 items-center rounded-md border border-(--theme-border) px-2 text-xs font-medium"
        >
          {`Cycle ${value}`}
        </button>
      }
    />
  )
}

/** Each option with a hint at its end, such as a cycle's dates: read with its label, and as legible as the label on the highlighted row. */
export const Hints: StoryObj<FieldArgs> = {
  render: (args) => <HintsDemo {...args} />,
}

const regions = Array.from({ length: 5000 }, (_, i) => `region-${String(i).padStart(4, '0')}`)

function ManyDemo(args: FieldArgs) {
  const [value, setValue] = useState<string | null>(null)
  return (
    <Combobox
      aria-label="Region"
      items={regions}
      value={value}
      onValueChange={setValue}
      disabled={args.disabled}
      aria-invalid={args.invalid}
      placeholder={args.placeholder}
    />
  )
}

/** Five thousand items; only the visible rows render. */
export const ManyItems: StoryObj<FieldArgs> = {
  render: (args) => <ManyDemo {...args} />,
}

function MultipleDemo(args: FieldArgs) {
  const [value, setValue] = useState<string[]>(['small'])
  return (
    <Combobox
      multiple
      aria-label="Instance sizes"
      items={sizes}
      value={value}
      onValueChange={setValue}
      disabled={args.disabled}
      aria-invalid={args.invalid}
      placeholder={args.placeholder}
    />
  )
}

export const Multiple: StoryObj<FieldArgs> = {
  render: (args) => <MultipleDemo {...args} />,
}

const longLabel = 'Research and Development Laboratory for Computational Fluid Dynamics, Building 4'

function LongChipDemo(args: FieldArgs) {
  const [value, setValue] = useState<string[]>(['lab', 'short'])
  return (
    <Combobox
      multiple
      aria-label="Sites"
      items={[
        { label: longLabel, value: 'lab' },
        { label: 'Annex', value: 'short' },
      ]}
      value={value}
      onValueChange={setValue}
      disabled={args.disabled}
      aria-invalid={args.invalid}
      placeholder={args.placeholder}
    />
  )
}

/** A chosen label longer than the field ends in an ellipsis, its × still in view. */
export const MultipleLongLabel: StoryObj<FieldArgs> = {
  decorators: [(Story) => <div className="w-64">{Story()}</div>],
  render: (args) => <LongChipDemo {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const field = canvas.getByRole('group')
    const remove = canvas.getByRole('button', { name: `Remove ${longLabel}` })
    const label = canvas.getByText(longLabel)
    await expect(label.scrollWidth).toBeGreaterThan(label.clientWidth)
    await expect(remove.getBoundingClientRect().right).toBeLessThanOrEqual(
      field.getBoundingClientRect().right,
    )
  },
}

/** A report's user filter searches names without offering to save or fill credentials. */
export const UserFilter: StoryObj<FieldArgs> = {
  args: { placeholder: 'All users' },
  render: (args) => (
    <Combobox
      multiple
      aria-label="User"
      items={['alice', 'bob', 'carol']}
      disabled={args.disabled}
      aria-invalid={args.invalid}
      placeholder={args.placeholder}
    />
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const input = canvas.getByRole('combobox', { name: 'User' })
    await expect(input).toHaveAttribute('data-1p-ignore')
    if (args.disabled) {
      return
    }
    await userEvent.type(input, 'bob')
    await userEvent.click(await screen.findByRole('option', { name: 'bob' }))
    await expect(canvas.getByText('bob')).toBeVisible()
    await expect(input).toHaveValue('')
  },
}

function UnlistedDemo(args: FieldArgs) {
  const [value, setValue] = useState<{ name: string } | null>({ name: 'retired-cluster' })
  return (
    <Combobox<{ name: string }>
      aria-label="Saved cluster"
      items={[{ label: 'current-cluster', value: { name: 'current-cluster' } }]}
      value={value}
      onValueChange={setValue}
      itemToStringLabel={(cluster) => cluster.name}
      disabled={args.disabled}
      aria-invalid={args.invalid}
      placeholder={args.placeholder}
    />
  )
}

/** A saved value the list no longer offers still shows, labeled by itemToStringLabel. */
export const UnlistedValue: StoryObj<FieldArgs> = {
  render: (args) => <UnlistedDemo {...args} />,
}

function AutocompleteDemo({ initial = '', ...args }: FieldArgs & { initial?: string }) {
  const [value, setValue] = useState(initial)
  return (
    <Autocomplete
      aria-label="When to run"
      items={[
        { label: 'Always, even after a failure', value: 'always()' },
        { label: 'Only after a failure', value: 'failure()' },
      ]}
      value={value}
      onValueChange={setValue}
      disabled={args.disabled}
      aria-invalid={args.invalid}
      placeholder={args.placeholder}
    />
  )
}

/** Free text with suggestions: any typed value is kept. */
export const FreeText: StoryObj<FieldArgs> = {
  render: (args) => <AutocompleteDemo {...args} />,
}

/** A typed value no suggestion matches: the button still lists every suggestion. */
export const FreeTextCustomValue: StoryObj<FieldArgs> = {
  render: (args) => <AutocompleteDemo {...args} initial="success()" />,
}

interface TagsArgs extends FieldArgs {
  maxItems: number
  maxLength: number
}

function TagsDemo({ maxItems, maxLength, ...args }: TagsArgs) {
  const [tags, setTags] = useState<string[]>(['python'])
  return (
    <Combobox
      multiple
      creatable
      maxItems={maxItems}
      maxLength={maxLength}
      aria-label="Tags"
      items={['python', 'gpu', 'genomics', 'machine-learning', 'visualization']}
      value={tags}
      // Tags read alike however they were typed.
      onValueChange={(next) => setTags([...new Set(next.map((tag) => tag.toLowerCase()))])}
      disabled={args.disabled}
      aria-invalid={args.invalid}
      placeholder="Add a tag"
    />
  )
}

/** Tags: pick suggestions or type new ones, Enter adding what was typed, up to a limit. */
export const Tags: StoryObj<TagsArgs> = {
  args: { maxItems: 4, maxLength: 30 },
  render: (args) => <TagsDemo {...args} />,
  play: async ({ canvasElement, args }) => {
    if (args.disabled) {
      return
    }
    const canvas = within(canvasElement)
    await userEvent.type(canvas.getByRole('combobox', { name: 'Tags' }), 'Climate{Enter}')
    await expect(await canvas.findByRole('button', { name: 'Remove climate' })).toBeInTheDocument()
  },
}

interface Region {
  id: string
  name: string
  zone: string
  nodes: number
  gpus: string
}

const areas: Region[] = [
  { id: 'use1', name: 'us-east-1', zone: 'Virginia', nodes: 48, gpus: 'H100' },
  { id: 'usw2', name: 'us-west-2', zone: 'Oregon', nodes: 32, gpus: 'A100' },
  { id: 'euc1', name: 'eu-central-1', zone: 'Frankfurt', nodes: 12, gpus: 'L4' },
  { id: 'apn1', name: 'ap-northeast-1', zone: 'Tokyo', nodes: 6, gpus: 'None' },
]

function RegionDetails({ region }: { region: Region | undefined }) {
  if (!region) {
    return <p className="m-0 p-4 text-xs">Highlight a region to see its capacity.</p>
  }
  return (
    <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 p-4 text-xs">
      <dt className="text-(--theme-muted-text-color)">Zone</dt>
      <dd className="m-0">{region.zone}</dd>
      <dt className="text-(--theme-muted-text-color)">Nodes</dt>
      <dd className="m-0">{region.nodes}</dd>
      <dt className="text-(--theme-muted-text-color)">GPUs</dt>
      <dd className="m-0">{region.gpus}</dd>
    </dl>
  )
}

function DetailsDemo({ width, ...args }: FieldArgs & { width: number }) {
  const [value, setValue] = useState<string[]>([])
  const byId = (id: string | undefined) => areas.find((region) => region.id === id)
  return (
    <div style={{ width }}>
      <Combobox
        multiple
        aria-label="Regions"
        items={areas.map((region) => ({
          value: region.id,
          label: region.name,
          description: `${region.nodes} nodes`,
          // The pane is hidden from assistive technology, so the option says what it would.
          accessibleDescription: `${region.nodes} nodes in ${region.zone}, ${region.gpus} GPUs`,
          badge:
            region.gpus === 'H100' ? (
              <span className="rounded bg-(--theme-muted-panel-bg) px-1 text-[10px]">Fastest</span>
            ) : undefined,
        }))}
        value={value}
        onValueChange={setValue}
        disabled={args.disabled}
        placeholder={args.placeholder}
        details={(id) => <RegionDetails region={byId(id)} />}
        detailsSummary={(id) => {
          const region = byId(id)
          return region && `${region.zone} · ${region.gpus} GPUs`
        }}
      />
    </div>
  )
}

/** A pane beside the list follows the highlighted item, from the keyboard or the pointer. Below
 *  30rem it gives way to a line under the highlighted item. */
export const Details: StoryObj<FieldArgs & { width: number }> = {
  args: { width: 560 },
  argTypes: { width: { control: { type: 'range', min: 280, max: 720, step: 20 } } },
  decorators: [(Story) => <div>{Story()}</div>],
  render: (args) => <DetailsDemo {...args} />,
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('combobox', { name: 'Regions' })
    await userEvent.click(field)
    await userEvent.keyboard('{ArrowDown}')
    await expect(
      await screen.findByRole('option', { description: '48 nodes in Virginia, H100 GPUs' }),
    ).toBeInTheDocument()
  },
}

/** The same at a phone's width: the line under the highlighted item stands in for the pane. */
export const DetailsNarrow: StoryObj<FieldArgs & { width: number }> = {
  ...Details,
  args: { width: 340 },
}

function HostSearchDemo(args: FieldArgs) {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ query: string; items: string[] }>({ query: '', items: [] })
  const loading = query !== found.query
  return (
    <Combobox
      multiple
      aria-label="Users"
      items={found.items}
      onQueryChange={(next) => {
        setQuery(next)
        // Stands in for a request to the server.
        setTimeout(
          () =>
            setFound({
              query: next,
              items: ['ada', 'grace', 'katherine', 'margaret']
                .filter((name) => name.includes(next.toLowerCase()))
                .map((name) => `${name}@example.com`),
            }),
          600,
        )
      }}
      loading={loading}
      disabled={args.disabled}
      placeholder="Search users"
    />
  )
}

/** The host filters, such as on a server: `items` show as given, with `loading` while it searches. */
export const HostSearch: StoryObj<FieldArgs> = {
  render: (args) => <HostSearchDemo {...args} />,
  play: async ({ canvasElement }) => {
    await userEvent.type(within(canvasElement).getByRole('combobox', { name: 'Users' }), 'gr')
    await expect(await screen.findByRole('status')).toHaveTextContent('Searching…')
    await expect(
      await screen.findByRole('option', { name: 'grace@example.com' }, { timeout: 2000 }),
    ).toBeInTheDocument()
  },
}
