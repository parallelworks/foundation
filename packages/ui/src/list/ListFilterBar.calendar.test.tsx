// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const datePicker = vi.hoisted(() => ({
  loads: 0,
  // Each download waits on this, so a test can hold it or fail it.
  arrives: () => Promise.resolve(),
}))

// The filter bar keeps the calendar once it has loaded, so each test starts from fresh copies of
// both. vi.resetModules() keeps a mock's result, so the date picker's mock is registered again.
async function renderDateFilter() {
  vi.resetModules()
  vi.doMock('../components/DatePicker', async (importOriginal) => {
    datePicker.loads++
    await datePicker.arrives()
    return importOriginal()
  })
  const { ListPage } = await import('./ListPage')
  const { useListView } = await import('./listView')
  function Dated() {
    const view = useListView<{ due: string }>({
      storageKey: 'calendar',
      columns: [{ key: 'name', label: 'Name', alwaysVisible: true }],
      filterFields: [{ key: 'due', label: 'Due', kind: 'date', pinned: true, value: (r) => r.due }],
    })
    return <ListPage view={view}>{null}</ListPage>
  }
  render(<Dated />)
  return screen.getByRole('button', { name: 'Value: Any' })
}

beforeEach(() => {
  datePicker.loads = 0
  datePicker.arrives = () => Promise.resolve()
})

describe('ListFilterBar date filter', () => {
  it('downloads the calendar only once a date filter opens, and shows it on Custom', async () => {
    const value = await renderDateFilter()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(datePicker.loads).toBe(0)
    fireEvent.click(value)
    await waitFor(() => expect(datePicker.loads).toBe(1))
    fireEvent.click(await screen.findByRole('button', { name: 'Custom…' }))
    expect(await screen.findByRole('grid')).toBeInTheDocument()
    expect(datePicker.loads).toBe(1)
  })

  it('keeps the presets while the calendar downloads', async () => {
    let arrive = () => {}
    datePicker.arrives = () =>
      new Promise((resolve) => {
        arrive = resolve
      })
    fireEvent.click(await renderDateFilter())
    fireEvent.click(await screen.findByRole('button', { name: 'Custom…' }))
    expect(screen.getByRole('button', { name: 'Last 7 days' })).toBeInTheDocument()
    expect(screen.queryByRole('grid')).not.toBeInTheDocument()
    arrive()
    expect(await screen.findByRole('grid')).toBeInTheDocument()
  })

  it('keeps the list when the calendar fails to download, and loads it on retry', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    datePicker.arrives = () => Promise.reject(new Error('offline'))
    fireEvent.click(await renderDateFilter())
    fireEvent.click(await screen.findByRole('button', { name: 'Custom…' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load the date picker.")
    expect(screen.getByRole('button', { name: 'Value: Any' })).toBeInTheDocument()
    const failedLoads = datePicker.loads
    datePicker.arrives = () => Promise.resolve()
    fireEvent.click(
      within(screen.getByRole('alert').parentElement!).getByRole('button', { name: 'Retry' }),
    )
    expect(await screen.findByRole('grid')).toBeInTheDocument()
    expect(datePicker.loads).toBe(failedLoads + 1)
    logged.mockRestore()
  })
})
