// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Component, type ReactNode } from 'react'
import { ChatConfigProvider, resolveChatConfig } from '../../core/config'
import type { ApprovalPart, ChatMessage } from '../../types'

const block = vi.hoisted(() => ({
  // Downloads begun, and downloads that have arrived.
  started: 0,
  loads: 0,
  // Each download waits on this, so a test can hold it or fail it.
  arrives: () => Promise.resolve(),
}))

const approval: ApprovalPart = {
  kind: 'approval',
  id: 'a1',
  approvalKind: 'confirm',
  toolName: 'Bash',
  command: 'rm -rf ./build',
}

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

type Parts = typeof import('./AgentMessageParts').default

// The transcript keeps the block once it has loaded, so a test starts from fresh copies of both,
// as a session that has just opened does. vi.resetModules() keeps a mock's result, so the block's
// mock is registered again.
async function freshTranscript(): Promise<Parts> {
  vi.resetModules()
  vi.doMock('./ApprovalBlock', async (importOriginal) => {
    block.started++
    await block.arrives()
    block.loads++
    return importOriginal<object>()
  })
  return (await import('./AgentMessageParts')).default
}

function draw(AgentMessageParts: Parts, message: ChatMessage) {
  return render(
    <HostBoundary>
      <ChatConfigProvider value={resolveChatConfig()}>
        <AgentMessageParts message={message} />
      </ChatConfigProvider>
    </HostBoundary>,
  )
}

/** Holds the next download until the returned function is called. */
function holdDownload() {
  let arrive = () => {}
  block.arrives = () =>
    new Promise<void>((resolve) => {
      arrive = resolve
    })
  return () => {
    arrive()
  }
}

afterEach(() => {
  cleanup()
  block.arrives = () => Promise.resolve()
  block.started = 0
  block.loads = 0
})

describe('an approval drawn on demand', () => {
  it('draws nothing while its block downloads, then the approval, and at once from then on', async () => {
    const AgentMessageParts = await freshTranscript()
    const release = holdDownload()
    draw(AgentMessageParts, {
      id: 'm1',
      role: 'assistant',
      parts: [approval, { kind: 'notice', text: 'still drawn' }],
    })
    expect(screen.getByText('still drawn')).toBeVisible()
    expect(screen.queryByTestId('approval-part')).not.toBeInTheDocument()
    await waitFor(() => expect(block.started).toBe(1))
    await release()
    expect(await screen.findByText('rm -rf ./build')).toBeInTheDocument()
    // A later approval finds the block loaded, and draws without waiting.
    cleanup()
    draw(AgentMessageParts, { id: 'm2', role: 'assistant', parts: [approval] })
    expect(screen.getByTestId('approval-part')).toHaveTextContent('rm -rf ./build')
    await act(async () => {})
    expect(block.started).toBe(1)
  })

  it('keeps the transcript when the block fails to download, and loads it on retry', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    block.arrives = () => Promise.reject(new Error('offline'))
    const AgentMessageParts = await freshTranscript()
    draw(AgentMessageParts, {
      id: 'm1',
      role: 'assistant',
      parts: [approval, { kind: 'notice', text: 'still drawn' }],
    })
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load this approval.")
    expect(screen.getByText('still drawn')).toBeVisible()
    expect(screen.queryByTestId('host-boundary')).not.toBeInTheDocument()
    await waitFor(() => expect(block.started).toBe(1))
    block.arrives = () => Promise.resolve()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('approval-part')).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await waitFor(() => expect(block.started).toBe(2))
    logged.mockRestore()
  })
})
