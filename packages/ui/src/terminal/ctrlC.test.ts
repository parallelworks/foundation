import { describe, expect, it, vi } from 'vitest'
import { copySelectionOnCtrlC, isCtrlC } from './ctrlC'

const key = (overrides: Partial<KeyboardEvent>) => ({
  type: 'keydown',
  keyCode: 67,
  ctrlKey: true,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...overrides,
})

describe('isCtrlC', () => {
  it('matches ctrl+c on keydown', () => {
    expect(isCtrlC(key({}))).toBe(true)
  })

  it('ignores keyup and keypress', () => {
    expect(isCtrlC(key({ type: 'keyup' }))).toBe(false)
    expect(isCtrlC(key({ type: 'keypress' }))).toBe(false)
  })

  it('ignores c without ctrl', () => {
    expect(isCtrlC(key({ ctrlKey: false }))).toBe(false)
  })

  it('ignores ctrl+c with another modifier', () => {
    expect(isCtrlC(key({ shiftKey: true }))).toBe(false)
    expect(isCtrlC(key({ altKey: true }))).toBe(false)
    expect(isCtrlC(key({ metaKey: true }))).toBe(false)
  })

  it('ignores other ctrl keys', () => {
    expect(isCtrlC(key({ keyCode: 86 }))).toBe(false)
  })
})

describe('copySelectionOnCtrlC', () => {
  const setup = (selection: string, overrides: Partial<KeyboardEvent> = {}) => ({
    terminal: {
      getSelection: vi.fn(() => selection),
      clearSelection: vi.fn(),
    },
    event: { ...key(overrides), preventDefault: vi.fn() },
    copy: vi.fn(),
  })

  it('copies and clears the selection instead of sending ^C', () => {
    const { terminal, event, copy } = setup('ls -la')
    expect(copySelectionOnCtrlC(terminal, event, copy)).toBe(true)
    expect(copy).toHaveBeenCalledWith('ls -la')
    expect(terminal.clearSelection).toHaveBeenCalled()
    expect(event.preventDefault).toHaveBeenCalled()
  })

  it('lets ^C through without selected text', () => {
    const { terminal, event, copy } = setup('')
    expect(copySelectionOnCtrlC(terminal, event, copy)).toBe(false)
    expect(copy).not.toHaveBeenCalled()
    expect(terminal.clearSelection).not.toHaveBeenCalled()
    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  it('leaves other keys alone with text selected', () => {
    const { terminal, event, copy } = setup('ls -la', { keyCode: 86 })
    expect(copySelectionOnCtrlC(terminal, event, copy)).toBe(false)
    expect(copy).not.toHaveBeenCalled()
    expect(terminal.clearSelection).not.toHaveBeenCalled()
  })
})
