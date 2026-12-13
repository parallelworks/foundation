// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { MessagePart } from '../../types'

const logViewer = vi.hoisted(() => ({
  loads: 0,
  // Each download waits on this, so a test can hold it or fail it.
  arrives: () => Promise.resolve(),
}))

const command: MessagePart = {
  kind: 'tool_call',
  id: 't1',
  name: 'Bash',
  args: JSON.stringify({ command: 'ls' }),
  status: 'ok',
  result: '\u001b[31mfile-a\u001b[0m\nfile-b',
}

// The transcript keeps the viewer once it has loaded, so each test starts from fresh copies of
// both. vi.resetModules() keeps a mock's result, so the viewer's mock is registered again.
async function renderCommand({ expandAll }: { expandAll?: boolean } = {}) {
  vi.resetModules()
  vi.doMock('../../../logviewer/LogViewer', async (importOriginal) => {
    logViewer.loads++
    await logViewer.arrives()
    return importOriginal()
  })
  const { default: AgentMessageParts, ExpandAllProvider } = await import('./AgentMessageParts')
  const view = render(
    <ExpandAllProvider value={expandAll}>
      <AgentMessageParts message={{ id: 'm1', role: 'assistant', parts: [command] }} />
    </ExpandAllProvider>,
  )
  return { ...view, toggle: screen.getByRole('button', { name: /Bash/ }) }
}

beforeEach(() => {
  logViewer.loads = 0
  logViewer.arrives = () => Promise.resolve()
})

describe('a command’s output', () => {
  it('downloads the log viewer only once a command’s output opens', async () => {
    const { toggle } = await renderCommand()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(logViewer.loads).toBe(0)
    fireEvent.click(toggle)
    expect(await screen.findByTestId('logviewer')).toHaveTextContent('file-a')
    expect(logViewer.loads).toBe(1)
  })

  it('starts the download as the pointer or focus reaches the command', async () => {
    const { toggle } = await renderCommand()
    fireEvent.pointerEnter(screen.getByTestId('tool-call-part'))
    await waitFor(() => expect(logViewer.loads).toBe(1))
    fireEvent.focus(toggle)
    fireEvent.click(toggle)
    // Loaded before it opened, the viewer draws at once.
    expect(screen.getByTestId('logviewer')).toHaveTextContent('file-a')
    expect(logViewer.loads).toBe(1)
  })

  it('shows the output as plain lines while the viewer downloads', async () => {
    let arrive = () => {}
    logViewer.arrives = () =>
      new Promise((resolve) => {
        arrive = resolve
      })
    const { toggle } = await renderCommand()
    fireEvent.click(toggle)
    expect(screen.getByTestId('output-loading')).toBeInTheDocument()
    expect(screen.getByText('file-a')).toBeVisible()
    expect(screen.getByText('file-b')).toBeVisible()
    expect(screen.queryByTestId('logviewer')).not.toBeInTheDocument()
    await waitFor(() => expect(logViewer.loads).toBe(1))
    arrive()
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
    const failedLoads = logViewer.loads
    logViewer.arrives = () => Promise.resolve()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('logviewer')).toHaveTextContent('file-a')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(logViewer.loads).toBe(failedLoads + 1)
    logged.mockRestore()
  })

  it('opens with expand all, its text readable before the viewer arrives', async () => {
    let arrive = () => {}
    logViewer.arrives = () =>
      new Promise((resolve) => {
        arrive = resolve
      })
    const { container } = await renderCommand({ expandAll: true })
    const { visibleText } = await import('../../core/transcriptFind')
    expect(visibleText(container)).toContain('file-a\nfile-b')
    expect(visibleText(container)).not.toContain('Filter logs')
    await waitFor(() => expect(logViewer.loads).toBe(1))
    arrive()
    expect(await screen.findByTestId('logviewer')).toHaveTextContent('file-b')
    expect(visibleText(container)).toContain('file-a\nfile-b')
  })
})
