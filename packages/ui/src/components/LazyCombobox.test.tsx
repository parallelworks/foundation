// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { mockListLayout } from '../test/layout'

const combobox = vi.hoisted(() => ({
  loads: 0,
  // Each download waits on this, so a test can hold it or fail it.
  arrives: () => Promise.resolve(),
}))

const models = [
  { label: 'Small', value: 'small' },
  { label: 'Large', value: 'large' },
]

// The picker keeps the combobox once it has loaded, so each test starts from fresh copies of
// both. vi.resetModules() keeps a mock's result, so the combobox's mock is registered again.
async function renderPicker(
  props: {
    onOpenChange?: (open: boolean) => void
    onValueChange?: (value: string | null) => void
  } = {},
) {
  vi.resetModules()
  vi.doMock('./Combobox', async (importOriginal) => {
    combobox.loads++
    await combobox.arrives()
    return importOriginal()
  })
  const { LazyCombobox } = await import('./LazyCombobox')
  render(
    <>
      <LazyCombobox
        aria-label="Model"
        placeholder="Search models"
        items={models}
        value="small"
        trigger={<button type="button">Pick</button>}
        {...props}
      />
      <button type="button">Elsewhere</button>
    </>,
  )
  return screen.getByRole('combobox', { name: 'Model Small' })
}

beforeAll(() => {
  mockListLayout()
})

beforeEach(() => {
  combobox.loads = 0
  combobox.arrives = () => Promise.resolve()
})

describe('LazyCombobox', () => {
  it('draws its button, named for its label and value, before the combobox downloads', async () => {
    combobox.arrives = () => new Promise(() => {})
    const trigger = await renderPicker()
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')
    expect(trigger).toHaveTextContent('Pick')
    expect(combobox.loads).toBe(0)
  })

  it('downloads the combobox as the pointer reaches the button', async () => {
    // jsdom has no idle callback, and the stand-in for it would load the combobox too.
    vi.stubGlobal('requestIdleCallback', () => 0)
    vi.stubGlobal('cancelIdleCallback', () => {})
    try {
      const trigger = await renderPicker()
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(combobox.loads).toBe(0)
      fireEvent.pointerEnter(trigger, { pointerType: 'mouse' })
      await waitFor(() => expect(combobox.loads).toBe(1))
    } finally {
      // Unmounted first, since unmounting cancels the idle callback.
      cleanup()
      vi.unstubAllGlobals()
    }
  })

  it.each([
    ['a press', (trigger: HTMLElement) => fireEvent.click(trigger)],
    ['ArrowDown', (trigger: HTMLElement) => fireEvent.keyDown(trigger, { key: 'ArrowDown' })],
  ])(
    'opens on %s with focus in its search, and Escape returns focus to the button',
    async (_, open) => {
      const onOpenChange = vi.fn()
      const trigger = await renderPicker({ onOpenChange })
      trigger.focus()
      open(trigger)
      const search = await screen.findByRole('combobox', { name: 'Model' })
      await waitFor(() => expect(search).toHaveFocus())
      expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(2)
      expect(onOpenChange).toHaveBeenCalledWith(true)

      fireEvent.keyDown(search, { key: 'Escape' })
      const button = screen.getByRole('combobox', { name: 'Model Small' })
      await waitFor(() => expect(button).toHaveFocus())
      expect(button).toHaveAttribute('aria-expanded', 'false')
      expect(onOpenChange).toHaveBeenLastCalledWith(false)
    },
  )

  it('says it is busy while the list downloads, then opens it', async () => {
    let arrive = () => {}
    combobox.arrives = () =>
      new Promise((resolve) => {
        arrive = resolve
      })
    const trigger = await renderPicker()
    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-busy', 'true')
    await waitFor(() => expect(combobox.loads).toBe(1))
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    await act(async () => arrive())
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
  })

  it('keeps the button when the list fails to download, and opens it on retry', async () => {
    combobox.arrives = () => Promise.reject(new Error('offline'))
    const trigger = await renderPicker()
    fireEvent.click(trigger)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load the options.")
    expect(trigger).toBeInTheDocument()
    expect(trigger).not.toHaveAttribute('aria-busy')
    const failedLoads = combobox.loads
    combobox.arrives = () => Promise.resolve()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
    expect(combobox.loads).toBe(failedLoads + 1)
  })

  it('becomes the combobox once loaded, handing focus to its button, where typing picks', async () => {
    const onValueChange = vi.fn()
    const trigger = await renderPicker({ onValueChange })
    act(() => trigger.focus())
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Model Small' })).not.toBe(trigger),
    )
    const button = screen.getByRole('combobox', { name: 'Model Small' })
    await waitFor(() => expect(button).toHaveFocus())
    fireEvent.keyDown(button, { key: 'l' })
    await waitFor(() => expect(onValueChange).toHaveBeenCalledWith('large'))
    expect(button).toHaveAttribute('aria-expanded', 'false')
  })

  it('waits for the pointer to leave before becoming the combobox, so a press lands on one button', async () => {
    const trigger = await renderPicker()
    fireEvent.pointerEnter(trigger, { pointerType: 'mouse' })
    await waitFor(() => expect(combobox.loads).toBe(1))
    await act(() => Promise.resolve())
    expect(screen.getByRole('combobox', { name: 'Model Small' })).toBe(trigger)
    fireEvent.pointerLeave(trigger, { pointerType: 'mouse' })
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Model Small' })).not.toBe(trigger),
    )
  })

  it('closes on Escape while its list downloads, keeping Escape from a dialog it sits in', async () => {
    const { comboboxDownload } = await import('../test/lazyCombobox')
    const { LazyCombobox, LazyComboboxLoader } = await import('./LazyCombobox')
    const onOpenChange = vi.fn()
    const dialogHeard = vi.fn()
    render(
      // biome-ignore lint/a11y/noStaticElementInteractions: stands in for a dialog that closes on Escape
      <div onKeyDown={(event) => event.key === 'Escape' && dialogHeard()}>
        <LazyComboboxLoader value={comboboxDownload('held').loader}>
          <LazyCombobox
            aria-label="Model"
            items={models}
            value="small"
            onOpenChange={onOpenChange}
            trigger={<button type="button">Pick</button>}
          />
        </LazyComboboxLoader>
      </div>,
    )
    const trigger = screen.getByRole('combobox', { name: 'Model Small' })
    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-busy', 'true')
    fireEvent.keyDown(trigger, { key: 'Escape' })
    expect(trigger).not.toHaveAttribute('aria-busy')
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
    expect(dialogHeard).not.toHaveBeenCalled()
  })

  it('opens on the chosen row when its list arrives while its host holds it open', async () => {
    const { comboboxDownload } = await import('../test/lazyCombobox')
    const { LazyCombobox, LazyComboboxLoader } = await import('./LazyCombobox')
    const download = comboboxDownload('held')
    const many = Array.from({ length: 6 }, (_, i) => ({ label: `Size ${i}`, value: `s${i}` }))
    render(
      <LazyComboboxLoader value={download.loader}>
        <LazyCombobox
          aria-label="Size"
          items={many}
          value="s4"
          open
          trigger={<button type="button">Pick</button>}
        />
      </LazyComboboxLoader>,
    )
    await act(async () => download.arrive())
    const listbox = await screen.findByRole('listbox')
    await waitFor(() =>
      expect(within(listbox).getByRole('option', { name: 'Size 4' })).toHaveAttribute(
        'data-highlighted',
      ),
    )
  })

  it("runs a host trigger ref's cleanup once as the Combobox replaces its button, never passing null", async () => {
    const { comboboxDownload } = await import('../test/lazyCombobox')
    const { LazyCombobox, LazyComboboxLoader } = await import('./LazyCombobox')
    const download = comboboxDownload('held')
    // As a host's ref that observes its element and stops in its cleanup.
    const seen: (HTMLElement | null)[] = []
    let cleanups = 0
    const hostRef = (element: HTMLElement | null) => {
      seen.push(element)
      return () => {
        cleanups++
      }
    }
    render(
      <LazyComboboxLoader value={download.loader}>
        <LazyCombobox
          aria-label="Model"
          items={models}
          value="small"
          trigger={
            <button type="button" ref={hostRef}>
              Pick
            </button>
          }
        />
      </LazyComboboxLoader>,
    )
    const standIn = screen.getByRole('combobox', { name: 'Model Small' })
    expect(seen).toEqual([standIn])

    await act(async () => download.arrive())
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Model Small' })).not.toBe(standIn),
    )
    expect(seen).toEqual([standIn, screen.getByRole('combobox', { name: 'Model Small' })])
    expect(cleanups).toBe(1)
  })

  /** A picker beside a message box, whose list's code is held back until `arrive()`. */
  async function renderBesideMessage(
    initially: 'held' | 'failing',
    { controlled }: { controlled: boolean },
  ) {
    const { comboboxDownload } = await import('../test/lazyCombobox')
    const { LazyCombobox, LazyComboboxLoader } = await import('./LazyCombobox')
    const download = comboboxDownload(initially)
    const onOpenChange = vi.fn()
    function Host() {
      const [open, setOpen] = useState(false)
      return (
        <LazyComboboxLoader value={download.loader}>
          <LazyCombobox
            aria-label="Model"
            items={models}
            value="small"
            {...(controlled
              ? {
                  open,
                  onOpenChange: (next: boolean) => {
                    onOpenChange(next)
                    setOpen(next)
                  },
                }
              : { onOpenChange })}
            trigger={<button type="button">Pick</button>}
          />
          <input aria-label="Message" />
        </LazyComboboxLoader>
      )
    }
    render(<Host />)
    return {
      download,
      onOpenChange,
      trigger: screen.getByRole('combobox', { name: 'Model Small' }),
      message: screen.getByRole('textbox', { name: 'Message' }),
    }
  }

  it.each([
    ['held open by its host', true],
    ['opened from its button', false],
  ])(
    'gives up when a press lands elsewhere while its list downloads, %s',
    async (_, controlled) => {
      const { download, onOpenChange, trigger, message } = await renderBesideMessage('held', {
        controlled,
      })
      fireEvent.click(trigger)
      expect(trigger).toHaveAttribute('aria-busy', 'true')
      // The person moves on to the message box and types there.
      fireEvent.pointerDown(message)
      act(() => message.focus())
      expect(trigger).not.toHaveAttribute('aria-busy')

      await act(async () => download.arrive())
      await act(() => new Promise((resolve) => setTimeout(resolve, 300)))
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
      expect(message).toHaveFocus()
      expect(onOpenChange.mock.calls.filter(([next]) => next === false)).toHaveLength(1)
    },
  )

  it('keeps waiting through a press on its own button, and opens once its list arrives', async () => {
    const { download, onOpenChange, trigger } = await renderBesideMessage('held', {
      controlled: true,
    })
    fireEvent.click(trigger)
    fireEvent.pointerDown(trigger)
    expect(trigger).toHaveAttribute('aria-busy', 'true')
    await act(async () => download.arrive())
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })

  it('closes its failure note on a press elsewhere', async () => {
    const { onOpenChange, trigger, message } = await renderBesideMessage('failing', {
      controlled: true,
    })
    fireEvent.click(trigger)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    fireEvent.pointerDown(message)
    fireEvent.mouseDown(message)
    fireEvent.click(message)
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
  })
})
