// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Component, type ComponentType, type ReactNode } from 'react'
import type { MessagePart } from '../../types'

const logViewer = vi.hoisted(() => ({
  // Downloads begun, and downloads that have arrived.
  started: 0,
  loads: 0,
  // Each download waits on this, so a test can hold it or fail it.
  arrives: () => Promise.resolve(),
}))

const command = (id: string, result = '\u001b[31mfile-a\u001b[0m\nfile-b'): MessagePart => ({
  kind: 'tool_call',
  id,
  name: 'Bash',
  args: JSON.stringify({ command: 'ls' }),
  status: 'ok',
  result,
})

/** What reaches the host's own boundary above the transcript. */
class HostBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  override state = { error: undefined as unknown }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  override render() {
    return this.state.error ? (
      <div data-testid="host-boundary">{String(this.state.error)}</div>
    ) : (
      this.props.children
    )
  }
}

// The transcript keeps the viewer once it has loaded, so each test starts from fresh copies of
// both. vi.resetModules() keeps a mock's result, so the viewer's mock is registered again.
async function renderCommand({
  expandAll,
  parts = [command('t1')],
  viewer,
}: {
  expandAll?: boolean
  parts?: MessagePart[]
  viewer?: ComponentType
} = {}) {
  vi.resetModules()
  vi.doMock('../../../logviewer/LogViewer', async (importOriginal) => {
    logViewer.started++
    await logViewer.arrives()
    const module = await importOriginal<object>()
    logViewer.loads++
    return viewer ? { ...module, LogViewer: viewer } : module
  })
  const { default: AgentMessageParts, ExpandAllProvider } = await import('./AgentMessageParts')
  const view = render(
    <HostBoundary>
      <ExpandAllProvider value={expandAll}>
        <AgentMessageParts message={{ id: 'm1', role: 'assistant', parts }} />
      </ExpandAllProvider>
    </HostBoundary>,
  )
  return { ...view, toggle: screen.getAllByRole('button', { name: /Bash/ })[0] as HTMLElement }
}

/** Holds the next download until the returned function is called. */
function holdDownload() {
  let arrive = () => {}
  logViewer.arrives = () =>
    new Promise((resolve) => {
      arrive = resolve
    })
  return async () => {
    await waitFor(() => expect(logViewer.started).toBe(1))
    arrive()
  }
}

beforeEach(() => {
  logViewer.started = 0
  logViewer.loads = 0
  logViewer.arrives = () => Promise.resolve()
})

/** Focuses a button and presses Enter on it, as a keyboard user does. */
function press(button: HTMLElement) {
  act(() => button.focus())
  activate(button)
}

/** Enter on a focused button: a browser sends the key, then a click with no pointer. */
function activate(button: HTMLElement) {
  fireEvent.keyDown(button, { key: 'Enter' })
  fireEvent.click(button, { detail: 0 })
}

/** A command opened with its download failing, whose Retry downloads the viewer when `arrive` lets
 *  it. */
async function failedThenHeld() {
  logViewer.arrives = () => Promise.reject(new Error('offline'))
  const { toggle } = await renderCommand()
  fireEvent.click(toggle)
  const output = screen.getByTestId('command-output')
  const retry = await within(output).findByRole('button', { name: 'Retry' })
  const started = logViewer.started
  let release = () => {}
  logViewer.arrives = () =>
    new Promise((resolve) => {
      release = resolve
    })
  const arrive = async () => {
    await waitFor(() => expect(logViewer.started).toBe(started + 1))
    release()
    await within(output).findByTestId('logviewer')
  }
  return { toggle, output, retry, arrive }
}

describe('a command’s output', () => {
  it('downloads the log viewer only once a command’s output opens', async () => {
    const { toggle } = await renderCommand()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(logViewer.started).toBe(0)
    fireEvent.click(toggle)
    expect(await screen.findByTestId('logviewer')).toHaveTextContent('file-a')
    expect(logViewer.loads).toBe(1)
  })

  it('starts the download as a mouse reaches the command, not as a finger lands on it', async () => {
    const { toggle } = await renderCommand()
    const row = screen.getByTestId('tool-call-part')
    fireEvent.pointerEnter(row, { pointerType: 'touch' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(logViewer.started).toBe(0)
    fireEvent.pointerEnter(row, { pointerType: 'mouse' })
    await waitFor(() => expect(logViewer.loads).toBe(1))
    fireEvent.click(toggle)
    // Loaded before it opened, the viewer draws at once.
    expect(screen.getByTestId('logviewer')).toHaveTextContent('file-a')
    expect(logViewer.started).toBe(1)
  })

  it('starts the download as focus reaches the command', async () => {
    const { toggle } = await renderCommand()
    act(() => toggle.focus())
    await waitFor(() => expect(logViewer.loads).toBe(1))
    fireEvent.click(toggle)
    expect(screen.getByTestId('logviewer')).toHaveTextContent('file-a')
    expect(logViewer.started).toBe(1)
  })

  it('shows the output as plain lines while the viewer downloads', async () => {
    const release = holdDownload()
    const { toggle } = await renderCommand()
    fireEvent.click(toggle)
    expect(screen.getByTestId('output-loading')).toBeInTheDocument()
    expect(screen.getByText('file-a')).toBeVisible()
    expect(screen.getByText('file-b')).toBeVisible()
    expect(screen.queryByTestId('logviewer')).not.toBeInTheDocument()
    await release()
    expect(await screen.findByTestId('logviewer')).toHaveTextContent('file-a')
    expect(screen.queryByTestId('output-loading')).not.toBeInTheDocument()
  })

  it('keeps the output when the viewer fails to download, and loads it on retry', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    logViewer.arrives = () => Promise.reject(new Error('offline'))
    const { toggle } = await renderCommand()
    fireEvent.click(toggle)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load the output viewer.")
    expect(screen.getByText('file-a')).toBeVisible()
    const failed = logViewer.started
    logViewer.arrives = () => Promise.resolve()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('logviewer')).toHaveTextContent('file-a')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(logViewer.started).toBe(failed + 1)
    logged.mockRestore()
  })

  it('draws every output that failed once one Retry loads the viewer', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    logViewer.arrives = () => Promise.reject(new Error('offline'))
    await renderCommand({
      expandAll: true,
      parts: [command('t1'), { kind: 'notice', text: 'between' }, command('t2', 'file-c')],
    })
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2))
    logViewer.arrives = () => Promise.resolve()
    const [first] = screen.getAllByTestId('tool-call-part')
    fireEvent.click(within(first as HTMLElement).getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.getAllByTestId('logviewer')).toHaveLength(2))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getAllByTestId('logviewer')[1]).toHaveTextContent('file-c')
    logged.mockRestore()
  })

  it('keeps focus in the output when Retry is pressed from the keyboard', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    logViewer.arrives = () => Promise.reject(new Error('offline'))
    const { toggle } = await renderCommand()
    fireEvent.click(toggle)
    const output = screen.getByTestId('command-output')
    // The download fails again: focus goes to the new Retry.
    press(await within(output).findByRole('button', { name: 'Retry' }))
    expect(document.activeElement).not.toBe(document.body)
    await waitFor(() =>
      expect(document.activeElement).toBe(within(output).getByRole('button', { name: 'Retry' })),
    )
    // It arrives: focus waits in the output while it loads, then goes to the viewer's first control.
    let arrive = () => {}
    const started = logViewer.started
    logViewer.arrives = () =>
      new Promise((resolve) => {
        arrive = resolve
      })
    press(within(output).getByRole('button', { name: 'Retry' }))
    expect(document.activeElement).toBe(output)
    await waitFor(() => expect(logViewer.started).toBe(started + 1))
    arrive()
    await within(output).findByTestId('logviewer')
    expect(document.activeElement).toBe(within(output).getByRole('button', { name: 'Copy all' }))
    logged.mockRestore()
  })

  it('leaves focus where the reader took it while the viewer loaded', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { toggle, output, retry, arrive } = await failedThenHeld()
    press(retry)
    expect(document.activeElement).toBe(output)
    act(() => toggle.focus())
    await arrive()
    expect(document.activeElement).toBe(toggle)
    logged.mockRestore()
  })

  it('leaves focus on the page when the reader clicked elsewhere while the viewer loaded', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { output, retry, arrive } = await failedThenHeld()
    press(retry)
    expect(document.activeElement).toBe(output)
    // A click on a later reply's text: the transcript takes no focus, so it falls to the page.
    act(() => output.blur())
    expect(document.activeElement).toBe(document.body)
    await arrive()
    expect(document.activeElement).toBe(document.body)
    logged.mockRestore()
  })

  it('moves focus within the output without scrolling the transcript', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    logViewer.arrives = () => Promise.reject(new Error('offline'))
    const { toggle } = await renderCommand()
    fireEvent.click(toggle)
    const output = screen.getByTestId('command-output')
    const retry = await within(output).findByRole('button', { name: 'Retry' })
    act(() => retry.focus())
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
    // Retry fails again, then loads: focus moves to the output, the new Retry, the output again and
    // the viewer's first control.
    activate(retry)
    const again = await waitFor(() => {
      const button = within(output).getByRole('button', { name: 'Retry' })
      expect(document.activeElement).toBe(button)
      return button
    })
    logViewer.arrives = () => Promise.resolve()
    activate(again)
    await within(output).findByTestId('logviewer')
    expect(document.activeElement).toBe(within(output).getByRole('button', { name: 'Copy all' }))
    expect(focus).toHaveBeenCalledTimes(4)
    for (const [options] of focus.mock.calls) {
      expect(options).toEqual({ preventScroll: true })
    }
    expect(scroll).not.toHaveBeenCalled()
    focus.mockRestore()
    scroll.mockRestore()
    logged.mockRestore()
  })

  it('keeps focus in an output whose viewer arrives while its Retry has focus', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    logViewer.arrives = () => Promise.reject(new Error('offline'))
    await renderCommand({
      expandAll: true,
      parts: [command('t1'), { kind: 'notice', text: 'between' }, command('t2', 'file-c')],
    })
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2))
    const [first, second] = screen.getAllByTestId('command-output') as [HTMLElement, HTMLElement]
    act(() => within(second).getByRole('button', { name: 'Retry' }).focus())
    logViewer.arrives = () => Promise.resolve()
    // A pointer presses the other output's Retry, which leaves focus where it was.
    fireEvent.click(within(first).getByRole('button', { name: 'Retry' }))
    await within(second).findByTestId('logviewer')
    expect(document.activeElement).toBe(within(second).getByRole('button', { name: 'Copy all' }))
    logged.mockRestore()
  })

  it('leaves an error drawing the viewer to the host, rather than calling it a failed download', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const Broken = () => {
      throw new Error('the viewer broke')
    }
    const { toggle } = await renderCommand({ viewer: Broken })
    fireEvent.click(toggle)
    expect(await screen.findByTestId('host-boundary')).toHaveTextContent('the viewer broke')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    logged.mockRestore()
  })

  it('draws lines named like an object’s own properties', async () => {
    const lines = ['constructor', 'toString', '__proto__', 'hasOwnProperty']
    const { toggle } = await renderCommand({ parts: [command('t1', lines.join('\n'))] })
    fireEvent.click(toggle)
    const viewer = await screen.findByTestId('logviewer')
    for (const line of lines) {
      expect(within(viewer).getByText(line)).toBeInTheDocument()
    }
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByTestId('host-boundary')).not.toBeInTheDocument()
  })

  it('opens with expand all, its text readable before the viewer arrives', async () => {
    const release = holdDownload()
    const { container } = await renderCommand({ expandAll: true })
    const { visibleText } = await import('../../core/transcriptFind')
    expect(visibleText(container)).toContain('file-a\nfile-b')
    expect(visibleText(container)).not.toContain('Filter logs')
    await release()
    expect(await screen.findByTestId('logviewer')).toHaveTextContent('file-b')
    expect(visibleText(container)).toContain('file-a\nfile-b')
  })
})
