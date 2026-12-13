// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

const slider = vi.hoisted(() => ({
  loads: 0,
  // Each download waits on this, so a test can hold it or fail it.
  arrives: () => Promise.resolve(),
}))

// The picker keeps the slider once it has loaded, so each test starts from fresh copies of both.
// vi.resetModules() keeps a mock's result, so the slider's mock is registered again.
async function renderPicker() {
  vi.resetModules()
  vi.doMock('./EffortSlider', async (importOriginal) => {
    slider.loads++
    await slider.arrives()
    return importOriginal()
  })
  const { default: EffortPicker } = await import('./EffortPicker')
  render(<EffortPicker effort="high" onPick={vi.fn()} />)
  return screen.getByRole('button', { name: 'Effort: high' })
}

beforeEach(() => {
  slider.loads = 0
  slider.arrives = () => Promise.resolve()
})

describe('EffortPicker slider', () => {
  it('downloads the slider only as the chip is about to open it', async () => {
    const chip = await renderPicker()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(slider.loads).toBe(0)
    fireEvent.pointerEnter(chip)
    await waitFor(() => expect(slider.loads).toBe(1))
  })

  it('opens a slider loaded ahead with its thumb focused', async () => {
    const chip = await renderPicker()
    fireEvent.focus(chip)
    await waitFor(() => expect(slider.loads).toBe(1))
    await act(() => Promise.resolve())
    fireEvent.click(chip)
    const thumb = await screen.findByRole('slider', { name: 'Effort' })
    await waitFor(() => expect(thumb).toHaveFocus())
  })

  it('moves focus to the thumb when the slider arrives after the panel opened', async () => {
    let arrive = () => {}
    slider.arrives = () =>
      new Promise((resolve) => {
        arrive = resolve
      })
    fireEvent.click(await renderPicker())
    expect(await screen.findByRole('status')).toBeInTheDocument()
    await act(async () => arrive())
    const thumb = await screen.findByRole('slider', { name: 'Effort' })
    await waitFor(() => expect(thumb).toHaveFocus())
  })

  it('says so with Retry when the slider fails to download, and loads it on retry', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    slider.arrives = () => Promise.reject(new Error('offline'))
    fireEvent.click(await renderPicker())
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load the slider.")
    const failedLoads = slider.loads
    slider.arrives = () => Promise.resolve()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('slider', { name: 'Effort' })).toBeInTheDocument()
    expect(slider.loads).toBe(failedLoads + 1)
    logged.mockRestore()
  })
})
