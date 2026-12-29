// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const datePicker = vi.hoisted(() => ({
  loads: 0,
  // Each download waits on this, so a test can hold it or fail it.
  arrives: () => Promise.resolve(),
}))

vi.mock('../components/Provider', async (importOriginal) =>
  (await import('../test/engine')).mockEngineHooks(importOriginal),
)

// The log viewer keeps the date picker once it has loaded, so each test starts from fresh copies of
// both. vi.resetModules() keeps a mock's result, so the date picker's mock is registered again.
async function renderTimeFilter() {
  vi.resetModules()
  vi.doMock('../components/DatePicker', async (importOriginal) => {
    datePicker.loads++
    await datePicker.arrives()
    return importOriginal()
  })
  const { LogViewer } = await import('./index')
  render(<LogViewer log="line" width="100%" inline enableTimeRangeFilter />)
  return screen.getByRole('button', { name: /Time range/ })
}

beforeEach(() => {
  datePicker.loads = 0
  datePicker.arrives = () => Promise.resolve()
})

describe('LogViewer time filter', () => {
  it('downloads the date picker only once the pointer or focus reaches its button', async () => {
    const trigger = await renderTimeFilter()
    expect(datePicker.loads).toBe(0)
    fireEvent.pointerEnter(trigger)
    await waitFor(() => expect(datePicker.loads).toBe(1))
    fireEvent.focus(trigger)
    fireEvent.click(trigger)
    expect(
      await within(await screen.findByRole('dialog')).findByRole('button', { name: 'From' }),
    ).toBeInTheDocument()
    expect(datePicker.loads).toBe(1)
  })

  it('shows the panel and focuses its first control while the date picker downloads', async () => {
    let arrive = () => {}
    datePicker.arrives = () =>
      new Promise((resolve) => {
        arrive = resolve
      })
    fireEvent.click(await renderTimeFilter())
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Filter by time range')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Apply' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'From' })).not.toBeInTheDocument()
    await waitFor(() =>
      expect(document.activeElement).toBe(within(dialog).getAllByRole('button')[0]),
    )
    arrive()
    expect(await within(dialog).findByRole('button', { name: 'From' })).toBeInTheDocument()
  })

  it('keeps the log viewer when the date picker fails to download, and loads it on retry', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    datePicker.arrives = () => Promise.reject(new Error('offline'))
    fireEvent.click(await renderTimeFilter())
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      "Couldn't load the date picker.",
    )
    expect(screen.getByPlaceholderText('Filter logs')).toBeInTheDocument()
    datePicker.arrives = () => Promise.resolve()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }))
    expect(await within(dialog).findByRole('button', { name: 'From' })).toBeInTheDocument()
    expect(datePicker.loads).toBe(2)
    logged.mockRestore()
  })
})
