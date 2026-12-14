import { Terminal } from '@xterm/xterm'
import { describe, expect, it } from 'vitest'
import { KittyKeyboardTracker, kittyEnterSequence, trackKittyKeyboard } from './kittyKeyboard'

describe('KittyKeyboardTracker', () => {
  it('is inactive until the protocol is requested', () => {
    const tracker = new KittyKeyboardTracker()
    expect(tracker.active).toBe(false)
  })

  it('activates on set with the disambiguate flag (CSI =1;1u)', () => {
    const tracker = new KittyKeyboardTracker()
    tracker.set([1, 1])
    expect(tracker.active).toBe(true)
  })

  it('deactivates on a zero set (CSI =0;1u)', () => {
    const tracker = new KittyKeyboardTracker()
    tracker.set([1, 1])
    tracker.set([0, 1])
    expect(tracker.active).toBe(false)
  })

  it('defaults set mode to 1 when omitted', () => {
    const tracker = new KittyKeyboardTracker()
    tracker.set([1])
    expect(tracker.active).toBe(true)
  })

  it('ors flags in set mode 2 and clears them in mode 3', () => {
    const tracker = new KittyKeyboardTracker()
    tracker.set([2, 1])
    expect(tracker.active).toBe(false)
    tracker.set([1, 2])
    expect(tracker.active).toBe(true)
    tracker.set([1, 3])
    expect(tracker.active).toBe(false)
  })

  it('ignores unknown set modes', () => {
    const tracker = new KittyKeyboardTracker()
    tracker.set([1, 1])
    tracker.set([0, 9])
    expect(tracker.active).toBe(true)
  })

  it('activates on push and restores the previous state on pop', () => {
    const tracker = new KittyKeyboardTracker()
    tracker.push([1])
    expect(tracker.active).toBe(true)
    tracker.pop([])
    expect(tracker.active).toBe(false)
  })

  it('pops multiple entries at once', () => {
    const tracker = new KittyKeyboardTracker()
    tracker.push([1])
    tracker.push([1])
    tracker.push([0])
    tracker.pop([2])
    expect(tracker.active).toBe(true)
  })

  it('resets flags when popping past the bottom of the stack', () => {
    const tracker = new KittyKeyboardTracker()
    tracker.set([1, 1])
    tracker.pop([5])
    expect(tracker.active).toBe(false)
  })

  it('restores the first pushed state when pop count equals stack depth', () => {
    const tracker = new KittyKeyboardTracker()
    tracker.set([1, 1])
    tracker.push([0])
    tracker.push([0])
    tracker.pop([2])
    expect(tracker.active).toBe(true)
  })

  it('handles an absurd pop count without looping', () => {
    const tracker = new KittyKeyboardTracker()
    tracker.push([1])
    tracker.pop([2147483647])
    expect(tracker.active).toBe(false)
  })

  it('clears all state on reset', () => {
    const tracker = new KittyKeyboardTracker()
    tracker.push([1])
    tracker.push([1])
    tracker.reset()
    expect(tracker.active).toBe(false)
    tracker.pop([1])
    expect(tracker.active).toBe(false)
  })

  it('treats a pushed zero-flags entry as inactive', () => {
    const tracker = new KittyKeyboardTracker()
    tracker.set([1, 1])
    tracker.push([0])
    expect(tracker.active).toBe(false)
    tracker.pop([1])
    expect(tracker.active).toBe(true)
  })

  it('reads subparam arrays like plain params', () => {
    const tracker = new KittyKeyboardTracker()
    tracker.set([[1], [1]])
    expect(tracker.active).toBe(true)
  })

  it('always reports the sequence as handled', () => {
    const tracker = new KittyKeyboardTracker()
    expect(tracker.set([1, 1])).toBe(true)
    expect(tracker.push([1])).toBe(true)
    expect(tracker.pop([1])).toBe(true)
  })
})

describe('trackKittyKeyboard', () => {
  const write = (term: Terminal, data: string) =>
    new Promise<void>((resolve) => term.write(data, resolve))

  it('tracks the set sequences through the real xterm parser', async () => {
    const term = new Terminal({ allowProposedApi: true })
    const tracker = trackKittyKeyboard(term)
    await write(term, 'startup output\x1b[=1;1umore output')
    expect(tracker.active).toBe(true)
    await write(term, '\x1b[=0;1u')
    expect(tracker.active).toBe(false)
  })

  it('tracks push and pop through the real xterm parser', async () => {
    const term = new Terminal({ allowProposedApi: true })
    const tracker = trackKittyKeyboard(term)
    await write(term, '\x1b[>1u')
    expect(tracker.active).toBe(true)
    await write(term, '\x1b[<u')
    expect(tracker.active).toBe(false)
  })

  it('leaves the capability query and unrelated sequences alone', async () => {
    const term = new Terminal({ allowProposedApi: true })
    const tracker = trackKittyKeyboard(term)
    await write(term, '\x1b[?u\x1b[1;2u\x1b[0m')
    expect(tracker.active).toBe(false)
  })

  it('clears stuck state on full (RIS) and soft (DECSTR) reset', async () => {
    const term = new Terminal({ allowProposedApi: true })
    const tracker = trackKittyKeyboard(term)
    await write(term, '\x1b[=1;1u')
    expect(tracker.active).toBe(true)
    await write(term, '\x1bc')
    expect(tracker.active).toBe(false)
    await write(term, '\x1b[=1;1u\x1b[!p')
    expect(tracker.active).toBe(false)
  })
})

describe('kittyEnterSequence', () => {
  const mods = (overrides: Partial<KeyboardEvent>) => ({
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    ...overrides,
  })

  it('encodes shift+enter', () => {
    expect(kittyEnterSequence(mods({ shiftKey: true }))).toBe('\x1b[13;2u')
  })

  it('encodes ctrl+enter', () => {
    expect(kittyEnterSequence(mods({ ctrlKey: true }))).toBe('\x1b[13;5u')
  })

  it('combines modifier bits', () => {
    expect(kittyEnterSequence(mods({ shiftKey: true, ctrlKey: true, altKey: true }))).toBe(
      '\x1b[13;8u',
    )
  })
})
