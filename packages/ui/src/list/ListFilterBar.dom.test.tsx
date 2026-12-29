// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { UIProvider } from '../components/Provider'
import { memoryStorage } from '../test/storage'
import type { ActiveFilter, FilterField, FilterOption } from './filterModel'
import { ListFilterBar } from './ListFilterBar'
import { ListPage } from './ListPage'
import { ListFilterMenu } from './ListViewControls'
import { useListView } from './listView'
import { useListFilters } from './useListFilters'

type Row = { status: string; owner: string }

const ROWS: Row[] = [
  { status: 'running', owner: 'alice' },
  { status: 'stopped', owner: 'bob' },
  { status: 'running', owner: 'carol' },
]

function Harness({
  defaultFilters,
  required = false,
  searchable,
  searchableFields,
  storageKey = 'bar',
}: {
  defaultFilters?: ActiveFilter[]
  required?: boolean
  searchable?: boolean
  searchableFields?: boolean
  storageKey?: string
}) {
  const view = useListView<Row>({
    storageKey,
    columns: [{ key: 'name', label: 'Name', alwaysVisible: true }],
    facets: [
      {
        key: 'status',
        label: 'Status',
        options: [
          { value: 'running', label: 'Running' },
          { value: 'stopped', label: 'Stopped' },
        ],
        matches: (row, selected) => selected.includes(row.status),
      },
    ],
    filterFields: [
      {
        key: 'owner',
        label: 'Owner',
        kind: 'people',
        required,
        searchable,
        options: ['alice', 'bob', 'carol'].map((o) => ({ value: o, label: o })),
        value: (row) => row.owner,
      },
    ],
    defaultFilters,
  })
  const rows = view.applyFilters(ROWS)
  return (
    <ListPage
      view={view}
      toolbar={<ListFilterMenu view={view} searchableFields={searchableFields} />}
    >
      <output data-testid="rows">{rows.map((r) => r.owner).join(',')}</output>
    </ListPage>
  )
}

const rows = () => screen.getByTestId('rows').textContent

// The chip opens its picker a frame after it is asked to.
async function nextFrame() {
  await act(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))))
}

beforeEach(() => {
  Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true })
})

describe('the filter row', () => {
  it('shows nothing until a filter is on', () => {
    render(<Harness />)
    expect(screen.queryByRole('group', { name: 'Active filters' })).not.toBeInTheDocument()
  })

  it('chooses values beside their field without creating a draft chip', async () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Owner' }))
    expect(screen.queryByRole('group', { name: /Owner/ })).not.toBeInTheDocument()
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'bob' }))
    expect(rows()).toBe('bob')
    expect(screen.getByRole('group', { name: 'Owner is bob' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Filter, 1 on' })).toBeInTheDocument()
  })

  it('outlines each focused part of a chip in the focus color', () => {
    render(<Harness defaultFilters={[{ field: 'owner', op: 'is', values: ['bob'] }]} />)
    const parts = within(screen.getByRole('group', { name: 'Owner is bob' })).getAllByRole('button')
    expect(parts.length).toBeGreaterThan(1)
    for (const part of parts) {
      expect(part).toHaveClass('focus-visible:outline-2', 'focus-visible:outline-(--theme-focus)')
      expect(part).not.toHaveClass('outline-none')
    }
  })

  it('searches a short field list only when the bar asks for it', async () => {
    const { unmount } = render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
    await screen.findByRole('menuitem', { name: 'Owner' })
    expect(screen.queryByPlaceholderText('Filter by…')).not.toBeInTheDocument()
    unmount()

    render(<Harness searchableFields storageKey="fields" />)
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
    const fields = await screen.findByPlaceholderText('Filter by…')
    fields.focus()
    fireEvent.input(fields, { target: { value: 'own' }, inputType: 'insertText' })
    await waitFor(() =>
      expect(screen.queryByRole('menuitem', { name: 'Status' })).not.toBeInTheDocument(),
    )
    expect(screen.getByRole('menuitem', { name: 'Owner' })).toBeInTheDocument()
  })

  it('searches a short value list only for a field that asks for it', async () => {
    render(<Harness searchable />)
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Status' }))
    await nextFrame()
    await screen.findByRole('menuitemcheckbox', { name: 'Running' })
    expect(screen.queryByPlaceholderText('Filter by status…')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('menuitem', { name: 'Owner' }))
    await nextFrame()
    const values = await screen.findByPlaceholderText('Filter by owner…')
    values.focus()
    fireEvent.input(values, { target: { value: 'bo' }, inputType: 'insertText' })
    await waitFor(() =>
      expect(screen.queryByRole('menuitemcheckbox', { name: 'alice' })).not.toBeInTheDocument(),
    )
    expect(screen.getByRole('menuitemcheckbox', { name: 'bob' })).toBeInTheDocument()
  })

  it("shows a searchable dropdown's search as a field, focused on open, that its button clears", async () => {
    render(<Harness searchable searchableFields storageKey="search-field" />)
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
    const fields = await screen.findByRole('searchbox', { name: 'Filter by…' })
    expect(fields).toHaveAttribute('placeholder', 'Filter by…')
    await waitFor(() => expect(fields).toHaveFocus())
    expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument()
    fireEvent.input(fields, { target: { value: 'own' }, inputType: 'insertText' })
    fireEvent.click(await screen.findByRole('button', { name: 'Clear search' }))
    await waitFor(() => expect(fields).toHaveValue(''))
    expect(fields).toHaveFocus()
    expect(screen.getByRole('menuitem', { name: 'Status' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('menuitem', { name: 'Owner' }))
    await nextFrame()
    const values = await screen.findByRole('searchbox', { name: 'Filter by owner…' })
    expect(values).toHaveAttribute('placeholder', 'Filter by owner…')
    await waitFor(() => expect(values).toHaveFocus())
  })

  it('searches a long list of people, Enter taking the first match, chosen ones kept listed', async () => {
    render(<Harness searchable />)
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Owner' }))
    await nextFrame()
    const search = await screen.findByPlaceholderText('Filter by owner…')
    search.focus()
    fireEvent.input(search, { target: { value: 'car' }, inputType: 'insertText' })
    await waitFor(() =>
      expect(screen.getByRole('menuitemcheckbox', { name: 'carol' })).toHaveAttribute(
        'data-highlighted',
      ),
    )
    fireEvent.keyDown(search, { key: 'Enter' })
    await waitFor(() => expect(rows()).toBe('carol'))
    fireEvent.input(search, { target: { value: 'bo' }, inputType: 'insertText' })
    expect(await screen.findByRole('menuitemcheckbox', { name: 'bob' })).toBeInTheDocument()
    expect(screen.getByRole('menuitemcheckbox', { name: 'carol' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(screen.queryByRole('menuitemcheckbox', { name: 'alice' })).not.toBeInTheDocument()
    fireEvent.keyDown(search, { key: 'Enter' })
    await waitFor(() => expect(rows()).toBe('bob,carol'))
    vi.restoreAllMocks()
  })

  it('words the condition for how many values follow, and turns it to "is none of"', async () => {
    localStorage.setItem('bar:filters', JSON.stringify({ status: ['running', 'stopped'] }))
    render(<Harness />)
    const chip = screen.getByRole('group', { name: 'Status is any of Running, Stopped' })
    fireEvent.click(within(chip).getByRole('button', { name: 'Condition: is any of' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'is none of' }))
    expect(
      screen.getByRole('group', { name: 'Status is none of Running, Stopped' }),
    ).toBeInTheDocument()
    expect(rows()).toBe('')
  })

  it('reads filters an earlier version remembered', () => {
    localStorage.setItem('bar:filters', JSON.stringify({ status: ['stopped'] }))
    render(<Harness />)
    expect(rows()).toBe('bob')
    expect(screen.getByRole('group', { name: 'Status is Stopped' })).toBeInTheDocument()
  })

  it('removes a chip with its button or Backspace, and Clear empties the row', async () => {
    localStorage.setItem('bar:filters', JSON.stringify({ status: ['running'], owner: ['alice'] }))
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove Owner filter' }))
    expect(rows()).toBe('alice,carol')
    const status = screen.getByRole('button', { name: 'Value: Running' })
    fireEvent.keyDown(status, { key: 'Backspace' })
    expect(rows()).toBe('alice,bob,carol')
    expect(screen.queryByRole('group', { name: 'Active filters' })).not.toBeInTheDocument()
  })

  it('moves focus to the next chip, then the Filter button, as each remove button goes', async () => {
    localStorage.setItem('bar:filters', JSON.stringify({ status: ['running'], owner: ['alice'] }))
    render(<Harness />)
    const removeStatus = screen.getByRole('button', { name: 'Remove Status filter' })
    removeStatus.focus()
    fireEvent.click(removeStatus)
    const next = screen.getByRole('group', { name: 'Owner is alice' })
    await waitFor(() => expect(next).toContainElement(document.activeElement as HTMLElement))

    const removeOwner = screen.getByRole('button', { name: 'Remove Owner filter' })
    removeOwner.focus()
    fireEvent.click(removeOwner)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Filter' })).toHaveFocus())
  })

  it('moves focus to the Filter button from Clear, and from the last chip Backspace removes', async () => {
    localStorage.setItem('bar:filters', JSON.stringify({ status: ['running'], owner: ['alice'] }))
    const { unmount } = render(<Harness />)
    const clear = screen.getByRole('button', { name: 'Clear' })
    clear.focus()
    fireEvent.click(clear)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Filter' })).toHaveFocus())
    unmount()

    localStorage.setItem('bar:filters', JSON.stringify({ status: ['running'] }))
    render(<Harness />)
    const value = screen.getByRole('button', { name: 'Value: Running' })
    value.focus()
    fireEvent.keyDown(value, { key: 'Backspace' })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Filter' })).toHaveFocus())
  })

  it('moves focus once a store that applies changes later drops the chip', async () => {
    const field = {
      kind: 'enum' as const,
      options: [{ value: 'a', label: 'A' }],
    }
    let applyLater = () => {}
    function Later() {
      const [active, setActive] = useState<readonly ActiveFilter[]>([
        { field: 'queue', op: 'is', values: ['a'] },
        { field: 'zone', op: 'is', values: ['a'] },
      ])
      const filters = useListFilters({
        storageKey: 'later',
        fields: [
          { key: 'queue', label: 'Queue', ...field },
          { key: 'zone', label: 'Zone', ...field },
        ],
        remember: false,
        store: {
          value: active,
          onChange: (next) => {
            applyLater = () => setActive(next)
          },
        },
      })
      return <ListFilterBar filters={filters} />
    }
    render(<Later />)
    const remove = screen.getByRole('button', { name: 'Remove Queue filter' })
    remove.focus()
    fireEvent.click(remove)
    expect(remove).toHaveFocus()
    act(() => applyLater())
    const next = screen.getByRole('group', { name: 'Zone is A' })
    await waitFor(() => expect(next).toContainElement(document.activeElement as HTMLElement))
  })

  it('offers Reset to the page defaults only once they have changed', () => {
    render(<Harness defaultFilters={[{ field: 'status', op: 'is', values: ['running'] }]} />)
    expect(rows()).toBe('alice,carol')
    expect(screen.queryByRole('button', { name: 'Reset' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Status filter' }))
    // The row is gone with its last chip; the Filter menu still resets.
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reset' }))
    expect(rows()).toBe('alice,carol')
  })

  it('keeps a required chip, without a remove button, reading Any while unset', () => {
    render(<Harness required />)
    const chip = screen.getByRole('group', { name: 'Owner Any' })
    expect(within(chip).queryByRole('button', { name: /Remove/ })).not.toBeInTheDocument()
  })
})

describe('a URL store', () => {
  function UrlHarness({ initial }: { initial: ActiveFilter[] | null }) {
    const [value, setValue] = useState<ActiveFilter[] | null>(initial)
    const view = useListView<Row>({
      storageKey: 'url',
      columns: [],
      facets: [
        {
          key: 'status',
          label: 'Status',
          options: [
            { value: 'running', label: 'Running' },
            { value: 'stopped', label: 'Stopped' },
          ],
          matches: (row, selected) => selected.includes(row.status),
        },
      ],
      filterStore: { value, onChange: setValue },
    })
    return (
      <>
        <ListFilterBar filters={view.filterState} />
        <output data-testid="rows">
          {view
            .applyFilters(ROWS)
            .map((r) => r.owner)
            .join(',')}
        </output>
      </>
    )
  }

  it('wins over what is remembered, and both take every change', async () => {
    localStorage.setItem('url:filters', JSON.stringify({ status: ['running'] }))
    render(<UrlHarness initial={[{ field: 'status', op: 'is', values: ['stopped'] }]} />)
    expect(rows()).toBe('bob')
    fireEvent.click(screen.getByRole('button', { name: 'Remove Status filter' }))
    await waitFor(() => expect(rows()).toBe('alice,bob,carol'))
    expect(JSON.parse(localStorage.getItem('url:filters') ?? 'null')).toEqual({})
  })

  it('leaves the remembered filters in place while it holds none', () => {
    localStorage.setItem('url:filters', JSON.stringify({ status: ['running'] }))
    render(<UrlHarness initial={null} />)
    expect(rows()).toBe('alice,carol')
  })
})

describe('a condition worded by count', () => {
  // As a plural rule words it: "one" for 1, "other" for 0 and for many.
  const byCount = {
    filters: {
      operator: (op: string, n: number) =>
        op === 'is' ? (n === 1 ? 'is' : 'is any of') : op === 'isNot' ? 'is not' : op,
    },
  }
  function Single() {
    const view = useListView<{ priority: string }>({
      storageKey: 'single',
      columns: [{ key: 'name', label: 'Name', alwaysVisible: true }],
      filterFields: [
        {
          key: 'priority',
          label: 'Priority',
          kind: 'enum',
          multiple: false,
          options: [
            { value: 'high', label: 'High' },
            { value: 'low', label: 'Low' },
          ],
          value: (r) => r.priority,
        },
      ],
    })
    return (
      <ListPage view={view} toolbar={<ListFilterMenu view={view} />}>
        {null}
      </ListPage>
    )
  }

  it('reads "is" after a single value is chosen from the menu', async () => {
    render(
      <UIProvider strings={byCount}>
        <Single />
      </UIProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Priority' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'High' }))
    const chip = await screen.findByRole('group', { name: /^Priority/ })
    expect(within(chip).getByText('is')).toBeInTheDocument()
    expect(within(chip).queryByText('is any of')).toBeNull()
  })

  it('reads "is" in the condition menu too, on a field of one value', async () => {
    localStorage.setItem('single:filters', JSON.stringify({ priority: ['high'] }))
    render(
      <UIProvider strings={byCount}>
        <Single />
      </UIProvider>,
    )
    const chip = screen.getByRole('group', { name: 'Priority is High' })
    fireEvent.click(within(chip).getByRole('button', { name: 'Condition: is' }))
    expect(await screen.findByRole('menuitemradio', { name: 'is' })).toBeInTheDocument()
  })
})

describe('a date chip', () => {
  function Dated() {
    const view = useListView<{ due: string }>({
      storageKey: 'dated',
      columns: [{ key: 'name', label: 'Name', alwaysVisible: true }],
      filterFields: [{ key: 'due', label: 'Due', kind: 'date', value: (r) => r.due }],
      defaultFilters: [{ field: 'due', op: 'is', values: ['2020-03-14'] }],
    })
    return <ListPage view={view}>{null}</ListPage>
  }

  it("reads its day in the provider's locale", () => {
    render(
      <UIProvider locale="de-DE">
        <Dated />
      </UIProvider>,
    )
    expect(screen.getByRole('group', { name: 'Due is 14.03.2020' })).toBeInTheDocument()
  })
})

describe('a date field with its own presets', () => {
  function Presets() {
    const view = useListView<{ at: string }>({
      storageKey: 'presets',
      columns: [{ key: 'name', label: 'Name', alwaysVisible: true }],
      filterFields: [
        {
          key: 'at',
          label: 'Time',
          kind: 'date',
          pinned: true,
          presets: ['-24h', '-365d', 'year', 'all'],
          value: (r) => r.at,
        },
      ],
    })
    return <ListPage view={view}>{null}</ListPage>
  }

  it('offers them, worded for hours, days, the year and every date', async () => {
    render(<Presets />)
    fireEvent.click(screen.getByRole('button', { name: 'Value: Any' }))
    for (const name of ['Last 24 hours', 'Last 365 days', 'This year', 'All time']) {
      expect(await screen.findByRole('button', { name })).toBeInTheDocument()
    }
    expect(screen.queryByRole('button', { name: 'Today' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'This year' }))
    expect(await screen.findByRole('group', { name: 'Time is This year' })).toBeInTheDocument()
  })
})

describe('quick filters', () => {
  function Quick({
    multiple,
    defaultFilters,
  }: {
    multiple?: boolean
    defaultFilters?: ActiveFilter[]
  }) {
    const view = useListView<Row>({
      storageKey: `quick-${multiple}-${defaultFilters?.length ?? 0}`,
      columns: [{ key: 'name', label: 'Name', alwaysVisible: true }],
      facets: [
        {
          key: 'status',
          label: 'Status',
          options: [
            { value: 'running', label: 'Running' },
            { value: 'stopped', label: 'Stopped' },
          ],
          matches: (row, selected) => selected.includes(row.status),
        },
      ],
      filterFields: [
        {
          key: 'mine',
          label: 'Needs attention',
          kind: 'boolean',
          value: (row) => row.owner === 'bob',
        },
      ],
      quickFilters: [
        {
          field: 'status',
          counts: { running: 2, stopped: 1 },
          all: { count: 3 },
          multiple,
        },
        { field: 'mine', counts: { true: 1 }, tone: 'warning' },
      ],
      defaultFilters,
    })
    const rows = view.applyFilters(ROWS)
    return (
      <ListPage view={view} toolbar={<ListFilterMenu view={view} />}>
        <output data-testid="rows">{rows.map((r) => r.owner).join(',')}</output>
      </ListPage>
    )
  }

  const toggle = (name: RegExp) => screen.getByRole('button', { name })
  const chip = (name: RegExp) => screen.queryByRole('group', { name })

  it('show their toggles with counts, All pressed, before any filter is on', () => {
    render(<Quick />)
    expect(toggle(/^All\s*3/)).toHaveAttribute('aria-pressed', 'true')
    expect(toggle(/^Running\s*2/)).toHaveAttribute('aria-pressed', 'false')
    expect(toggle(/^Needs attention\s*1/)).toHaveClass(
      'not-aria-pressed:text-(--theme-warning-text)',
    )
    expect(screen.queryByRole('group', { name: 'Active filters' })).not.toBeInTheDocument()
  })

  it('are the control for what they can say, with no chip beside them, and Clear empties them', () => {
    render(<Quick />)
    fireEvent.click(toggle(/^Running\s*2/))
    expect(rows()).toBe('alice,carol')
    expect(toggle(/^All\s*3/)).toHaveAttribute('aria-pressed', 'false')
    expect(chip(/^Status is/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(rows()).toBe('alice,bob,carol')
    expect(toggle(/^All\s*3/)).toHaveAttribute('aria-pressed', 'true')
  })

  it('leave a condition they cannot say to its chip, pressing nothing, not even All', () => {
    render(<Quick defaultFilters={[{ field: 'status', op: 'isNot', values: ['running'] }]} />)
    expect(rows()).toBe('bob')
    expect(chip(/^Status is not Running/)).toBeInTheDocument()
    expect(toggle(/^Running\s*2/)).toHaveAttribute('aria-pressed', 'false')
    expect(toggle(/^All\s*3/)).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(toggle(/^Running\s*2/))
    expect(rows()).toBe('alice,carol')
    expect(chip(/^Status is/)).not.toBeInTheDocument()
  })

  it('replace the last toggle when only one can be pressed', () => {
    render(<Quick multiple={false} />)
    fireEvent.click(toggle(/^Running\s*2/))
    fireEvent.click(toggle(/^Stopped\s*1/))
    expect(rows()).toBe('bob')
    expect(toggle(/^Running\s*2/)).toHaveAttribute('aria-pressed', 'false')
    expect(chip(/^Status is/)).toBeNull()
  })

  it('turn a yes-or-no field on and off', () => {
    render(<Quick />)
    fireEvent.click(toggle(/^Needs attention\s*1/))
    expect(rows()).toBe('bob')
    expect(toggle(/^Needs attention\s*1/)).toHaveAttribute('aria-pressed', 'true')
    // Only the toggles' group says it; no chip repeats it.
    expect(screen.getAllByRole('group', { name: 'Needs attention' })).toHaveLength(1)
    fireEvent.click(toggle(/^Needs attention\s*1/))
    expect(rows()).toBe('alice,bob,carol')
  })
})

describe('a narrow row', () => {
  function Narrow() {
    const [active, setActive] = useState<ActiveFilter[]>([
      { field: 'queue', op: 'is', values: ['provisioning'] },
    ])
    const filters = useListFilters({
      storageKey: 'narrow',
      fields: [
        {
          key: 'queue',
          label: 'Queue',
          kind: 'enum',
          options: [{ value: 'provisioning', label: 'provisioning' }],
        },
      ],
      remember: false,
      store: { value: active, onChange: setActive },
    })
    return (
      <>
        <ListFilterBar filters={filters} />
        <output data-testid="active">{active.map((f) => f.field).join(',')}</output>
      </>
    )
  }

  it('keeps Clear on the bar when space is tight', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 300,
    } as DOMRect)
    // Clear would wrap below "+".
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.hasAttribute('data-filter-clear') ? 40 : 0
    })
    render(<Narrow />)
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    await waitFor(() => expect(screen.getByTestId('active').textContent).toBe(''))
    vi.restoreAllMocks()
  })

  it('gives way down to the pressed toggle, so "+n more" never wraps', async () => {
    function Quick() {
      const [active, setActive] = useState<ActiveFilter[]>([
        { field: 'state', op: 'is', values: ['running'] },
      ])
      const filters = useListFilters({
        storageKey: 'narrow-quick',
        fields: [
          {
            key: 'state',
            label: 'State',
            kind: 'enum',
            options: ['discarded', 'retryable', 'running'].map((v) => ({ value: v, label: v })),
          },
        ],
        remember: false,
        store: { value: active, onChange: setActive },
        quick: [{ field: 'state' }],
      })
      return <ListFilterBar filters={filters} />
    }
    // A 300px row: toggles 110px wide, "+n more" 90px, wrapping as a real row does.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.tagName !== 'BUTTON') {
        return { width: 300, top: 0 } as DOMRect
      }
      const row = this.closest('div:not([role])')
      let x = 0
      let top = 0
      for (const button of row?.querySelectorAll('button') ?? []) {
        const w = button.hasAttribute('aria-pressed') ? 110 : 90
        if (x + w > 300) {
          x = 0
          top += 40
        }
        x += w
        if (button === this) {
          break
        }
      }
      return { width: 300, top } as DOMRect
    })
    render(<Quick />)
    await waitFor(() => expect(screen.getByRole('button', { name: '+2 more' })).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /^running/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: /^discarded/ })).toBeNull()
    vi.restoreAllMocks()
  })

  it('never leaves "+" leading a line of its own: it joins the "+n filters" sheet', async () => {
    function Two() {
      const [active, setActive] = useState<ActiveFilter[]>([
        { field: 'status', op: 'is', values: ['running'] },
        { field: 'owner', op: 'is', values: ['alice'] },
      ])
      const filters = useListFilters({
        storageKey: 'narrow-two',
        fields: [
          {
            key: 'status',
            label: 'Status',
            kind: 'enum',
            options: [{ value: 'running', label: 'Running' }],
          },
          {
            key: 'owner',
            label: 'Owner',
            kind: 'enum',
            options: [{ value: 'alice', label: 'alice' }],
          },
        ],
        remember: false,
        store: { value: active, onChange: setActive },
      })
      return <ListFilterBar filters={filters} />
    }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 358,
    } as DOMRect)
    // The chips and "+n filters" fill the first line; "+" and Clear wrap below them.
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      const wraps =
        this.hasAttribute('data-filter-add') ||
        this.hasAttribute('data-filter-clear') ||
        this.querySelector('[data-filter-add]') !== null
      return wraps ? 40 : 0
    })
    render(<Two />)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '+1 filter' })).toBeInTheDocument(),
    )
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Filter' })).toBeNull())
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument()
    // The sheet also offers both.
    fireEvent.click(screen.getByRole('button', { name: '+1 filter' }))
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByRole('button', { name: 'Filter' })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'Clear' })).toBeInTheDocument()
    vi.restoreAllMocks()
  })

  it('puts a lone chip in the sheet rather than leave "+" on a line under it', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 300,
    } as DOMRect)
    // The chip fills the first line, so "+" and Clear wrap under it while it shows.
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      const control =
        this.hasAttribute('data-filter-add') ||
        this.hasAttribute('data-filter-clear') ||
        this.querySelector('[data-filter-add]') !== null
      return control && document.querySelector('[data-filter-chip]') ? 40 : 0
    })
    render(<Narrow />)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '+1 filter' })).toBeInTheDocument(),
    )
    expect(document.querySelector('[data-filter-chip]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument()
    vi.restoreAllMocks()
  })

  it('moves focus on again when the chip that took it goes into the sheet', async () => {
    const field = { kind: 'enum' as const, options: [{ value: 'a', label: 'A' }] }
    function Two() {
      const [active, setActive] = useState<readonly ActiveFilter[]>([
        { field: 'queue', op: 'is', values: ['a'] },
        { field: 'zone', op: 'is', values: ['a'] },
      ])
      const filters = useListFilters({
        storageKey: 'narrow-focus',
        fields: [
          { key: 'queue', label: 'Queue', ...field },
          { key: 'zone', label: 'Zone', ...field },
        ],
        remember: false,
        store: { value: active, onChange: setActive },
      })
      return <ListFilterBar filters={filters} />
    }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 300,
    } as DOMRect)
    // "+" wraps under the chip left alone, which then gives way to the sheet.
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      const add =
        this.hasAttribute('data-filter-add') || this.querySelector('[data-filter-add]') !== null
      return add && document.querySelectorAll('[data-filter-chip]').length === 1 ? 40 : 0
    })
    render(<Two />)
    const remove = screen.getByRole('button', { name: 'Remove Queue filter' })
    remove.focus()
    fireEvent.click(remove)
    expect(await screen.findByRole('button', { name: '+1 filter' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Filter' })).toHaveFocus())
    vi.restoreAllMocks()
  })

  it('keeps Clear on the row where it fits after +', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 300,
    } as DOMRect)
    render(<Narrow />)
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument()
    vi.restoreAllMocks()
  })
})

describe("a row sharing its first line with the list's controls", () => {
  function Shared() {
    const [active, setActive] = useState<ActiveFilter[]>([
      { field: 'status', op: 'is', values: ['started', 'review'] },
    ])
    const filters = useListFilters({
      storageKey: 'shared-row',
      fields: [
        {
          key: 'status',
          label: 'Status',
          kind: 'enum',
          options: [
            { value: 'started', label: 'In progress' },
            { value: 'review', label: 'In review' },
          ],
        },
      ],
      remember: false,
      store: { value: active, onChange: setActive },
    })
    return (
      <ListFilterBar
        filters={filters}
        trailing={<button type="button">Save view</button>}
        end={<button type="button">Display</button>}
      />
    )
  }

  function valueWidth(client: number) {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.hasAttribute('data-filter-value') ? client : 0
    })
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.hasAttribute('data-filter-value') ? 140 : 0
    })
  }

  it('keeps the trailing action beside the controls while the chips read in full', () => {
    valueWidth(140)
    render(<Shared />)
    const save = screen.getByRole('button', { name: 'Save view' })
    expect(save.closest('[data-filter-trailing]')).toBeNull()
    expect(save.parentElement).toContainElement(screen.getByRole('button', { name: 'Display' }))
    vi.restoreAllMocks()
  })

  it("moves the trailing action to the chips' last line rather than crush a chip's value", async () => {
    // Beside Save view and Display, the value would show only "In …".
    valueWidth(30)
    render(<Shared />)
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Save view' }).closest('[data-filter-trailing]'),
      ).not.toBeNull(),
    )
    // The controls keep the first line's end.
    expect(screen.getByRole('button', { name: 'Display' }).closest('[role="group"]')).toBeNull()
    vi.restoreAllMocks()
  })
})

describe("a row's class beside the list's controls", () => {
  function Spaced({ initial }: { initial: ActiveFilter[] }) {
    const [active, setActive] = useState<ActiveFilter[]>(initial)
    const filters = useListFilters({
      storageKey: 'shared-row-class',
      fields: [
        {
          key: 'status',
          label: 'Status',
          kind: 'enum',
          options: [{ value: 'started', label: 'In progress' }],
        },
      ],
      remember: false,
      store: { value: active, onChange: setActive },
    })
    return (
      <ListFilterBar
        filters={filters}
        end={<button type="button">Display</button>}
        className="mb-2"
      />
    )
  }

  it.each([
    ['with a chip', [{ field: 'status', op: 'is', values: ['started'] }] as ActiveFilter[]],
    ['with no chip', [] as ActiveFilter[]],
  ])('goes on the line the controls share, %s', (_, initial) => {
    render(<Spaced initial={initial} />)
    const display = screen.getByRole('button', { name: 'Display' })
    const spaced = document.querySelectorAll('.mb-2')
    expect(spaced).toHaveLength(1)
    expect(spaced[0]).toContainElement(display)
  })
})

describe('a narrow row with required and pinned fields', () => {
  it('never puts their chips in the sheet, only the ones after them', async () => {
    function Fixed() {
      const [active, setActive] = useState<ActiveFilter[]>([
        { field: 'org', op: 'is', values: ['dev'] },
        { field: 'time', op: 'is', values: ['-30d'] },
        { field: 'group', op: 'is', values: ['hpc'] },
        { field: 'user', op: 'is', values: ['maya'] },
      ])
      const filters = useListFilters({
        storageKey: 'narrow-fixed',
        fields: [
          {
            key: 'org',
            label: 'Organization',
            kind: 'enum',
            required: true,
            options: [{ value: 'dev', label: 'dev' }],
          },
          { key: 'time', label: 'Time', kind: 'date', required: true },
          {
            key: 'group',
            label: 'Group',
            kind: 'enum',
            pinned: true,
            options: [{ value: 'hpc', label: 'hpc' }],
          },
          { key: 'user', label: 'User', kind: 'enum', options: [{ value: 'maya', label: 'maya' }] },
        ],
        remember: false,
        store: { value: active, onChange: setActive },
      })
      return <ListFilterBar filters={filters} />
    }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 300,
    } as DOMRect)
    // Two items to a line.
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      const items = Array.from(this.parentElement?.children ?? [])
      return Math.floor(items.indexOf(this) / 2) * 40
    })
    render(<Fixed />)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '+1 filter' })).toBeInTheDocument(),
    )
    const shown = Array.from(document.querySelectorAll('[data-filter-chip]')).map(
      (c) => c.textContent?.split(/\s|is/)[0],
    )
    expect(shown).toEqual(['Organization', 'Time', 'Group'])
    vi.restoreAllMocks()
  })
})

describe('editing values inside the filter menu', () => {
  function MenuHarness({
    fields,
    initial = [],
  }: {
    fields: FilterField[]
    initial?: ActiveFilter[]
  }) {
    const [value, onChange] = useState<ActiveFilter[]>(initial)
    const filters = useListFilters({
      storageKey: 'in-menu',
      fields,
      remember: false,
      store: { value, onChange },
    })
    return (
      <>
        <ListFilterMenu filters={filters} />
        <ListFilterBar filters={filters} />
        <output data-testid="active">{JSON.stringify(filters.active)}</output>
      </>
    )
  }
  const active = () => JSON.parse(screen.getByTestId('active').textContent ?? '[]')
  const openField = (name: string) => {
    fireEvent.click(screen.getAllByRole('button', { name: /^Filter(?:,|$)/ })[0]!)
    fireEvent.click(screen.getByRole('menuitem', { name }))
  }
  const status: FilterField = {
    key: 'status',
    label: 'Status',
    kind: 'enum',
    options: [
      { value: 'running', label: 'Running' },
      { value: 'stopped', label: 'Stopped' },
    ],
  }

  it('keeps multi-select open, preserves its condition, and removes the last selection', async () => {
    render(
      <MenuHarness
        fields={[status]}
        initial={[{ field: 'status', op: 'isNot', values: ['running'] }]}
      />,
    )
    openField('Status')
    const stopped = await screen.findByRole('menuitemcheckbox', { name: 'Stopped' })
    fireEvent.click(stopped)
    expect(active()).toEqual([{ field: 'status', op: 'isNot', values: ['running', 'stopped'] }])
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Running' }))
    fireEvent.click(stopped)
    expect(active()).toEqual([])
    expect(stopped).toBeInTheDocument()
    expect(document.querySelector('[data-filter-chip]')).toBeNull()
  })

  it('closes a single-value menu after choosing and edits it from the menu again', async () => {
    render(<MenuHarness fields={[{ ...status, multiple: false }]} />)
    openField('Status')
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Running' }))
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    openField('Status')
    expect(await screen.findByRole('menuitemradio', { name: 'Running' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Stopped' }))
    expect(active()).toEqual([{ field: 'status', op: 'is', values: ['stopped'] }])
  })

  it('chooses both boolean values without applying anything just by opening', async () => {
    render(<MenuHarness fields={[{ key: 'overdue', label: 'Overdue', kind: 'boolean' }]} />)
    openField('Overdue')
    expect(active()).toEqual([])
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'No' }))
    expect(active()).toEqual([{ field: 'overdue', op: 'is', values: ['false'] }])
  })

  it('keeps text through rerenders and cursor movement, and commits it with Enter', async () => {
    const fields: FilterField[] = [{ key: 'title', label: 'Title', kind: 'text' }]
    const { rerender } = render(<MenuHarness fields={fields} />)
    openField('Title')
    expect(await screen.findByRole('dialog', { name: 'Title' })).toBeInTheDocument()
    const input = await screen.findByRole('textbox', { name: 'Title' })
    fireEvent.change(input, { target: { value: '  Search results  ' } })
    rerender(<MenuHarness fields={[...fields]} />)
    fireEvent.keyDown(input, { key: 'ArrowLeft' })
    expect(input).toHaveValue('  Search results  ')
    expect(input).toBeInTheDocument()
    expect(active()).toEqual([])
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(active()).toEqual([{ field: 'title', op: 'contains', values: ['Search results'] }])
  })

  it('chooses a date preset beside its field', async () => {
    render(<MenuHarness fields={[{ key: 'due', label: 'Due', kind: 'date' }]} />)
    openField('Due')
    fireEvent.click(await screen.findByRole('button', { name: 'Last 7 days' }))
    expect(active()).toEqual([{ field: 'due', op: 'is', values: ['-7d'] }])
  })

  it('chooses a presence-only condition without inventing a value', async () => {
    render(
      <MenuHarness
        fields={[{ key: 'due', label: 'Due', kind: 'date', operators: ['isSet', 'isNotSet'] }]}
      />,
    )
    openField('Due')
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'is set' }))
    expect(active()).toEqual([{ field: 'due', op: 'isSet', values: [] }])
  })

  it('discards a new text value on Escape without creating a chip', async () => {
    render(<MenuHarness fields={[{ key: 'title', label: 'Title', kind: 'text' }]} />)
    openField('Title')
    const input = await screen.findByRole('textbox', { name: 'Title' })
    fireEvent.change(input, { target: { value: 'Discard this' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Title' })).toBeNull())
    expect(active()).toEqual([])
    expect(document.querySelector('[data-filter-chip]')).toBeNull()
  })

  it('keeps remotely loaded names in the chip and aborts a dismissed search', async () => {
    const calls: {
      query: string
      signal: AbortSignal
      resolve: (options: readonly FilterOption[]) => void
    }[] = []
    const loadOptions = (query: string, signal: AbortSignal) =>
      new Promise<readonly FilterOption[]>((resolve) => calls.push({ query, signal, resolve }))
    render(<MenuHarness fields={[{ key: 'owner', label: 'Owner', kind: 'people', loadOptions }]} />)
    openField('Owner')
    expect(await screen.findByText('Loading…')).toBeInTheDocument()
    await act(async () => calls[0]!.resolve([{ value: 'u-1', label: 'Maya Okafor' }]))
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Maya Okafor' }))
    expect(screen.getByRole('group', { name: 'Owner is Maya Okafor' })).toBeInTheDocument()
    const search = screen.getByRole('searchbox', { name: 'Filter by owner…' })
    fireEvent.change(search, { target: { value: 'Jonas' } })
    const last = calls.at(-1)!
    expect(last.query).toBe('Jonas')
    fireEvent.keyDown(search, { key: 'Escape' })
    await waitFor(() => expect(last.signal.aborted).toBe(true))
    expect(active()).toEqual([{ field: 'owner', op: 'is', values: ['u-1'] }])
  })

  it('searches fields independently from their values', async () => {
    render(
      <MenuHarness
        fields={[
          status,
          ...Array.from(
            { length: 8 },
            (_, i): FilterField => ({ key: `field${i}`, label: `Field ${i}`, kind: 'text' }),
          ),
        ]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
    const search = screen.getByRole('searchbox', { name: 'Filter by…' })
    fireEvent.change(search, { target: { value: 'Status' } })
    expect(screen.queryByRole('menuitem', { name: 'Field 0' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Status' }))
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Running' }))
    expect(active()).toEqual([{ field: 'status', op: 'is', values: ['running'] }])
  })
})

describe('chips from outside the list', () => {
  function Extra() {
    const [active, setActive] = useState<ActiveFilter[]>([
      { field: 'queue', op: 'is', values: ['ready'] },
    ])
    const filters = useListFilters({
      storageKey: 'extra',
      fields: [
        {
          key: 'queue',
          label: 'Queue',
          kind: 'enum',
          options: [{ value: 'ready', label: 'ready' }],
        },
      ],
      remember: false,
      store: { value: active, onChange: setActive },
    })
    return <ListFilterBar filters={filters} extraChips={<span data-testid="extra">Picked</span>} />
  }

  it("follow the list's own chips, before + and Clear", () => {
    const { container } = render(<Extra />)
    const extra = screen.getByTestId('extra')
    expect(within(screen.getByRole('group', { name: 'Active filters' })).getByTestId('extra')).toBe(
      extra,
    )
    const chip = container.querySelector('[data-filter-chip]')
    const add = container.querySelector('[data-filter-add]')
    const clear = container.querySelector('[data-filter-clear]')
    expect(chip?.compareDocumentPosition(extra)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(extra.compareDocumentPosition(add as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(extra.compareDocumentPosition(clear as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })
})
