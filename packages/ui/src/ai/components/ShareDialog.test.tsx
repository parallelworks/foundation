// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const dialog = vi.hoisted(() => ({
  loads: 0,
  // Each download waits on this, so a test can hold it or fail it.
  arrives: () => Promise.resolve(),
}))

// The button keeps the dialog once it has loaded, so each test starts from fresh copies of both.
// vi.resetModules() keeps a mock's result, so the dialog's mock is registered again.
async function renderShareButton() {
  vi.resetModules()
  vi.doMock('./ShareDialogImpl', async (importOriginal) => {
    dialog.loads++
    await dialog.arrives()
    return importOriginal()
  })
  const { ShareButton } = await import('./ShareDialog')
  const { makeStaticAdapter, StoryChat } = await import('../stories/harness')
  render(
    <StoryChat adapter={makeStaticAdapter({ sharing: true })}>
      <ShareButton conversationId="conv-1" />
    </StoryChat>,
  )
  return screen.getByRole('button', { name: 'Share conversation' })
}

beforeEach(() => {
  dialog.loads = 0
  dialog.arrives = () => Promise.resolve()
})

describe('ShareButton', () => {
  it('downloads the dialog only as the pointer or focus reaches the button', async () => {
    const button = await renderShareButton()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(dialog.loads).toBe(0)
    fireEvent.pointerEnter(button)
    await waitFor(() => expect(dialog.loads).toBe(1))
  })

  it('opens a dialog loaded ahead at once, with who has access', async () => {
    const button = await renderShareButton()
    fireEvent.focus(button)
    await waitFor(() => expect(dialog.loads).toBe(1))
    await act(() => Promise.resolve())
    fireEvent.click(button)
    const opened = screen.getByRole('dialog', { name: 'Share conversation' })
    expect(await within(opened).findByText('HPC Admins')).toBeInTheDocument()
  })

  it('opened before the dialog arrives, shows it loading, then the dialog', async () => {
    let arrive = () => {}
    dialog.arrives = () =>
      new Promise((resolve) => {
        arrive = resolve
      })
    fireEvent.click(await renderShareButton())
    await waitFor(() => expect(dialog.loads).toBe(1))
    const standIn = screen.getByRole('dialog', { name: 'Share conversation' })
    expect(within(standIn).getByRole('status')).toBeInTheDocument()
    expect(within(standIn).getByRole('button', { name: 'Save' })).toBeDisabled()
    await act(async () => arrive())
    expect(await screen.findByText('HPC Admins')).toBeInTheDocument()
  })

  it('says so with Retry when the dialog fails to download, and loads it on retry', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    dialog.arrives = () => Promise.reject(new Error('offline'))
    fireEvent.click(await renderShareButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't load the sharing settings.",
    )
    const failedLoads = dialog.loads
    dialog.arrives = () => Promise.resolve()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('HPC Admins')).toBeInTheDocument()
    expect(dialog.loads).toBe(failedLoads + 1)
    logged.mockRestore()
  })

  it('downloads the dialog again as Share opens it after a download that failed', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    dialog.arrives = () => Promise.reject(new Error('offline'))
    const share = await renderShareButton()
    fireEvent.click(share)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't load the sharing settings.",
    )
    const failedLoads = dialog.loads
    dialog.arrives = () => Promise.resolve()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    fireEvent.click(share)
    expect(await screen.findByText('HPC Admins')).toBeInTheDocument()
    expect(dialog.loads).toBe(failedLoads + 1)
    logged.mockRestore()
  })
})
