// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { LazyComboboxLoader } from '../components/LazyCombobox'
import { mockListLayout } from '../test/layout'
import { comboboxDownload } from '../test/lazyCombobox'
import { memoryStorage } from '../test/storage'
import type { ActiveFilter } from './filterModel'
import { ListPage } from './ListPage'
import { useListView } from './listView'

type Row = { owner: string }

const ROWS: Row[] = [{ owner: 'alice' }, { owner: 'bob' }, { owner: 'carol' }]

function Harness({ defaultFilters }: { defaultFilters?: ActiveFilter[] | undefined }) {
  const view = useListView<Row>({
    storageKey: 'lazy-picker',
    columns: [{ key: 'name', label: 'Name', alwaysVisible: true }],
    filterFields: [
      {
        key: 'owner',
        label: 'Owner',
        kind: 'people',
        // A long list of people's is searchable, which a Combobox draws.
        searchable: true,
        options: ['alice', 'bob', 'carol'].map((o) => ({ value: o, label: o })),
        value: (row) => row.owner,
      },
    ],
    defaultFilters,
  })
  return (
    <ListPage
      view={view}
      toolbar={
        // As a host adds a filter from elsewhere, such as a row's "Filter by owner".
        <button type="button" onClick={() => view.filterState.begin('owner')}>
          Filter by owner
        </button>
      }
    >
      <output data-testid="rows">
        {view
          .applyFilters(ROWS)
          .map((r) => r.owner)
          .join(',')}
      </output>
    </ListPage>
  )
}

function renderOn(download: ReturnType<typeof comboboxDownload>, defaultFilters?: ActiveFilter[]) {
  render(
    <LazyComboboxLoader value={download.loader}>
      <Harness defaultFilters={defaultFilters} />
    </LazyComboboxLoader>,
  )
}

const chip = () => screen.getByRole('group', { name: /^Owner/ })
const valueButton = () => within(chip()).getByRole('combobox', { name: /^Value: / })

// The chip opens its picker a frame after it is asked to.
async function nextFrame() {
  await act(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))))
}

beforeAll(() => {
  mockListLayout()
})

beforeEach(() => {
  Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true })
})

describe("a filter chip's searchable value, before its list has loaded", () => {
  it('opens on a chip just added once the list arrives, with focus in its search', async () => {
    const download = comboboxDownload('held')
    renderOn(download)
    fireEvent.click(screen.getByRole('button', { name: 'Filter by owner' }))
    await nextFrame()
    await waitFor(() => expect(valueButton()).toHaveAttribute('aria-busy', 'true'))
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

    await act(async () => download.arrive())
    const search = await screen.findByPlaceholderText('Filter by owner…')
    await waitFor(() => expect(search).toHaveFocus())
    fireEvent.click(await screen.findByRole('option', { name: 'bob' }))
    await waitFor(() => expect(screen.getByTestId('rows')).toHaveTextContent('bob'))
  })

  it('closes on Escape while it downloads, taking a chip that never got a value with it', async () => {
    renderOn(comboboxDownload('held'))
    fireEvent.click(screen.getByRole('button', { name: 'Filter by owner' }))
    await nextFrame()
    await waitFor(() => expect(valueButton()).toHaveAttribute('aria-busy', 'true'))
    // Focus moves to it, so Escape reaches it rather than the page or a drawer it sits in.
    await waitFor(() => expect(valueButton()).toHaveFocus())
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: /^Owner/ })).not.toBeInTheDocument(),
    )
  })

  it('discards a chip just added when a press lands elsewhere while it downloads, and opens nothing', async () => {
    const download = comboboxDownload('held')
    renderOn(download)
    fireEvent.click(screen.getByRole('button', { name: 'Filter by owner' }))
    await nextFrame()
    await waitFor(() => expect(valueButton()).toHaveAttribute('aria-busy', 'true'))
    fireEvent.pointerDown(screen.getByTestId('rows'))
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: /^Owner/ })).not.toBeInTheDocument(),
    )

    await act(async () => download.arrive())
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)))
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: /^Owner/ })).not.toBeInTheDocument()
  })

  it('opens from the keyboard, and Escape returns focus to the value', async () => {
    const download = comboboxDownload('held')
    renderOn(download, [{ field: 'owner', op: 'is', values: ['alice'] }])
    act(() => valueButton().focus())
    fireEvent.keyDown(valueButton(), { key: 'ArrowDown' })
    expect(valueButton()).toHaveAttribute('aria-busy', 'true')

    await act(async () => download.arrive())
    const search = await screen.findByPlaceholderText('Filter by owner…')
    await waitFor(() => expect(search).toHaveFocus())
    fireEvent.keyDown(search, { key: 'Escape' })
    await waitFor(() => expect(valueButton()).toHaveFocus())
    expect(valueButton()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByTestId('rows')).toHaveTextContent('alice')
  })

  it('keeps the chip when the list fails to download, and opens it on Retry', async () => {
    const download = comboboxDownload('failing')
    renderOn(download, [{ field: 'owner', op: 'is', values: ['alice'] }])
    fireEvent.click(valueButton())
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load the options.")
    expect(chip()).toBeInTheDocument()

    download.recover()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByPlaceholderText('Filter by owner…')).toBeInTheDocument()
  })
})
