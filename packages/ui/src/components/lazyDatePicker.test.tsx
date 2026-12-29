// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'

const datePicker = vi.hoisted(() => ({
  // Each download waits on this, so a test can fail it.
  arrives: () => Promise.resolve(),
}))

vi.mock('./Provider', async (importOriginal) =>
  (await import('../test/engine')).mockEngineHooks(importOriginal),
)

// A list's date filter and a log's time filter share one download of the date picker. Each test
// starts from fresh copies of them; vi.resetModules() keeps a mock's result, so the date picker's
// mock is registered again.
async function renderBoth() {
  vi.resetModules()
  vi.doMock('./DatePicker', async (importOriginal) => {
    await datePicker.arrives()
    return importOriginal()
  })
  const { ListPage } = await import('../list/ListPage')
  const { useListView } = await import('../list/listView')
  const { LogViewer } = await import('../logviewer/index')
  function Dated() {
    const view = useListView<{ due: string }>({
      storageKey: 'shared-calendar',
      columns: [{ key: 'name', label: 'Name', alwaysVisible: true }],
      filterFields: [{ key: 'due', label: 'Due', kind: 'date', pinned: true, value: (r) => r.due }],
    })
    return <ListPage view={view}>{null}</ListPage>
  }
  render(
    <>
      <Dated />
      <LogViewer log="line" width="100%" inline enableTimeRangeFilter />
    </>,
  )
  return {
    dateFilter: screen.getByRole('button', { name: 'Value: Any' }),
    timeFilter: screen.getByRole('button', { name: /Time range/ }),
  }
}

describe('the date picker on demand', () => {
  it('draws in a filter whose download failed once another of its users loads it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    datePicker.arrives = () => Promise.reject(new Error('offline'))
    const { dateFilter, timeFilter } = await renderBoth()
    fireEvent.click(dateFilter)
    fireEvent.click(await screen.findByRole('button', { name: 'Custom…' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load the date picker.")
    datePicker.arrives = () => Promise.resolve()
    // The log's time filter starts the download as the pointer reaches its button.
    fireEvent.pointerEnter(timeFilter)
    expect(await screen.findByRole('grid')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    logged.mockRestore()
  })
})
