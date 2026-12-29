// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const drawer = vi.hoisted(() => ({
  loads: 0,
  // Each download waits on this, so a test can hold it or fail it.
  arrives: () => Promise.resolve(),
}))

const groups = [{ key: 'all', label: 'All', items: [{ id: 'a', title: 'Item a' }] }]

// The list keeps the drawer once it has loaded, so each test starts from fresh copies of both.
// vi.resetModules() keeps a mock's result, so the drawer's mock is registered again.
async function renderList(drawerProps?: { open: boolean }) {
  vi.resetModules()
  vi.doMock('../../components/Drawer', async (importOriginal) => {
    drawer.loads++
    await drawer.arrives()
    return importOriginal()
  })
  const { ConversationSidebar } = await import('./ConversationSidebar')
  const onClose = vi.fn()
  const draw = (props: { open: boolean } | undefined) => (
    <ConversationSidebar
      label="Items"
      collapsed={false}
      onToggle={() => {}}
      toggleLabels={{ open: 'Open', close: 'Close' }}
      groups={groups}
      getKey={(i) => i.id}
      renderRow={(i) => <li>{i.title}</li>}
      {...(props && { drawer: { ...props, onClose, label: 'Items drawer' } })}
    />
  )
  const { rerender } = render(draw(drawerProps))
  return { onClose, setOpen: (open: boolean) => rerender(draw({ open })) }
}

beforeEach(() => {
  drawer.loads = 0
  drawer.arrives = () => Promise.resolve()
})

describe('ConversationSidebar drawer', () => {
  it('never downloads the drawer for a list beside what it lists', async () => {
    await renderList()
    expect(screen.getByText('Item a')).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(drawer.loads).toBe(0)
  })

  it('downloads the drawer as the list goes into one, before it opens', async () => {
    await renderList({ open: false })
    await waitFor(() => expect(drawer.loads).toBe(1))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opened before the drawer arrives, says it is loading under the drawer’s name', async () => {
    let arrive = () => {}
    drawer.arrives = () =>
      new Promise((resolve) => {
        arrive = resolve
      })
    await renderList({ open: true })
    await waitFor(() => expect(drawer.loads).toBe(1))
    const standIn = screen.getByRole('dialog', { name: 'Items drawer' })
    expect(within(standIn).getByRole('status')).toBeInTheDocument()
    await act(async () => arrive())
    expect(await screen.findByText('Item a')).toBeInTheDocument()
  })

  it('says so with Retry when the drawer fails to download, and loads it on retry', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    drawer.arrives = () => Promise.reject(new Error('offline'))
    const { onClose } = await renderList({ open: true })
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load this panel.")
    const failedLoads = drawer.loads
    drawer.arrives = () => Promise.resolve()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Item a')).toBeInTheDocument()
    expect(drawer.loads).toBe(failedLoads + 1)
    expect(onClose).not.toHaveBeenCalled()
    logged.mockRestore()
  })

  it('downloads the drawer again as it opens, after a download that failed while it was closed', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    drawer.arrives = () => Promise.reject(new Error('offline'))
    const { setOpen } = await renderList({ open: false })
    // The failure, which nobody saw: the drawer was closed. React logs what a boundary caught.
    await waitFor(() => expect(logged).toHaveBeenCalled())
    expect(drawer.loads).toBe(1)
    drawer.arrives = () => Promise.resolve()
    setOpen(true)
    expect(await screen.findByText('Item a')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(drawer.loads).toBe(2)
    logged.mockRestore()
  })
})
