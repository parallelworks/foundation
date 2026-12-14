// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createRef } from 'react'
import { fakeShell } from '../test/terminal'
import { writeOnlyClipboard } from './clipboard'
import { openWebLink } from './ShellTerminal'
import { Terminal, type TerminalHandle } from './Terminal'

// xterm reads the device pixel ratio through matchMedia, which jsdom lacks.
window.matchMedia ??= (media) => ({
  media,
  matches: false,
  onchange: null,
  addListener() {},
  removeListener() {},
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent: () => true,
})

const screenText = (handle: TerminalHandle | null) => {
  const buffer = handle?.terminal?.buffer.active
  if (!buffer) {
    return ''
  }
  const lines: string[] = []
  for (let i = 0; i < buffer.length; i++) {
    lines.push(buffer.getLine(i)?.translateToString(true) ?? '')
  }
  return lines.join('\n')
}

const keyboard = () => {
  const textarea = document.querySelector('textarea')
  if (!textarea) {
    throw new Error('the terminal has no input')
  }
  return textarea
}

describe('Terminal', () => {
  it("shows the shell's output and sends what is typed", async () => {
    const shell = fakeShell({ banner: 'hello from the shell' })
    const ref = createRef<TerminalHandle>()
    render(<Terminal connection={shell} ref={ref} webgl={false} />)
    await waitFor(() => expect(screenText(ref.current)).toContain('hello from the shell'))
    act(() => ref.current?.terminal?.input('colors\r'))
    expect(shell.sent).toContain('colors\r')
    expect(shell.sizes[0]).toEqual([80, 24])
  })

  it('sends control keys to the shell unless the host keeps them', () => {
    const shell = fakeShell()
    const { unmount } = render(<Terminal connection={shell} webgl={false} />)
    fireEvent.keyDown(keyboard(), { key: 'u', code: 'KeyU', keyCode: 85, ctrlKey: true })
    expect(shell.sent).toContain('\x15')
    unmount()

    const kept = fakeShell()
    const passThroughKey = vi.fn((event: KeyboardEvent) => event.ctrlKey && event.key === 'u')
    render(<Terminal connection={kept} webgl={false} passThroughKey={passThroughKey} />)
    fireEvent.keyDown(keyboard(), { key: 'u', code: 'KeyU', keyCode: 85, ctrlKey: true })
    expect(passThroughKey).toHaveBeenCalled()
    expect(kept.sent).not.toContain('\x15')
  })

  it('says it is connecting until the shell answers', () => {
    render(<Terminal connection={fakeShell()} connecting webgl={false} />)
    expect(screen.getByRole('status')).toHaveTextContent('Connecting…')
  })

  it("shows the shell's exit code and offers to reconnect", () => {
    const shell = fakeShell()
    const onReconnect = vi.fn()
    render(<Terminal connection={shell} onReconnect={onReconnect} webgl={false} />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    act(() => shell.end(2))
    expect(screen.getByRole('status')).toHaveTextContent('The shell exited with code 2.')
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    expect(onReconnect).toHaveBeenCalledOnce()
  })

  it("shows the host's words for a shell that ended without a code", () => {
    const { rerender } = render(<Terminal connection={fakeShell({ ended: null })} webgl={false} />)
    expect(screen.getByRole('status')).toHaveTextContent('The shell has ended.')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    const shell = fakeShell({ ended: null })
    rerender(<Terminal connection={shell} closedText="The host went away." webgl={false} />)
    expect(screen.getByRole('status')).toHaveTextContent('The host went away.')
  })

  it('starts over with a new connection, keeping what was on screen', async () => {
    const ref = createRef<TerminalHandle>()
    const { rerender } = render(
      <Terminal connection={fakeShell({ banner: 'first', ended: 0 })} ref={ref} webgl={false} />,
    )
    expect(screen.getByRole('status')).toBeInTheDocument()
    const terminal = ref.current?.terminal
    rerender(<Terminal connection={fakeShell({ banner: 'second' })} ref={ref} webgl={false} />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(ref.current?.terminal).toBe(terminal)
    await waitFor(() => expect(screenText(ref.current)).toMatch(/first[\s\S]*second/))
  })

  it('draws in the scheme it is given', () => {
    const { container } = render(
      <Terminal connection={fakeShell()} colorScheme="light" webgl={false} />,
    )
    expect(container.firstElementChild).toHaveAttribute('data-color-scheme', 'light')
  })
})

describe('openWebLink', () => {
  it('opens http and https links in a new tab without a way back to the page', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    openWebLink('https://example.com/a')
    expect(open).toHaveBeenCalledWith('https://example.com/a', '_blank', 'noopener,noreferrer')
    open.mockClear()
    openWebLink('javascript:alert(1)')
    openWebLink('file:///etc/passwd')
    openWebLink('not a url')
    expect(open).not.toHaveBeenCalled()
    open.mockRestore()
  })
})

describe('writeOnlyClipboard', () => {
  it('lets a program write the clipboard and never read it', async () => {
    const copy = vi.fn(async () => {})
    const clipboard = writeOnlyClipboard(copy)
    expect(await clipboard.readText('c' as never)).toBe('')
    await clipboard.writeText('p' as never, 'primary')
    expect(copy).not.toHaveBeenCalled()
    await clipboard.writeText('c' as never, 'copied')
    expect(copy).toHaveBeenCalledWith('copied')
  })
})
