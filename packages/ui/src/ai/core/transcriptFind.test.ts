// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mockCheckVisibility } from '../../test/visibility'
import type { ChatMessage as Message, MessagePart, ToolCallPart } from '../types'
import { findPattern, findRanges, MAX_MATCHES, storedHolds, transcriptOf } from './transcriptFind'

let restoreVisibility: () => void
beforeAll(() => {
  restoreVisibility = mockCheckVisibility()
})
afterAll(() => restoreVisibility())

function scope(html: string): HTMLElement {
  const el = document.createElement('div')
  el.innerHTML = html
  document.body.replaceChildren(el)
  return el
}

const found = (el: Element, query: string) => findRanges(el, query).map((r) => r.toString())

describe('findRanges', () => {
  it('finds a word that formatting splits across elements', () => {
    expect(found(scope('<p>The <code>time</code>out came</p>'), 'timeout')).toEqual(['timeout'])
  })

  it('ignores case and how much whitespace sits between words', () => {
    expect(found(scope('<p>Login   Test failed</p>'), 'login test')).toEqual(['Login   Test'])
  })

  it('does not run a word from one block into the next', () => {
    const el = scope('<p>time</p><p>out</p>')
    expect(found(el, 'timeout')).toEqual([])
    const [range] = findRanges(el, 'time out')
    expect(range?.startContainer.textContent).toBe('time')
    expect(range?.endContainer.textContent).toBe('out')
  })

  it('leaves out text a reader cannot see', () => {
    const el = scope(
      '<span class="sr-only">timeout</span><textarea>timeout</textarea><p>timeout</p>',
    )
    expect(findRanges(el, 'timeout')).toHaveLength(1)
  })

  it('leaves out all of a scope that sits in text a reader cannot see', () => {
    const el = scope('<div class="sr-only"><p id="inner">timeout</p></div><p>timeout</p>')
    expect(findRanges(el.querySelector('#inner') as Element, 'timeout')).toEqual([])
    expect(findRanges(el, 'timeout')).toHaveLength(1)
  })

  it('leaves out text under an element the page hides', () => {
    const el = scope('<div style="display: none"><p>timeout</p></div><p>a timeout</p>')
    expect(found(el, 'timeout')).toEqual(['timeout'])
    expect(findRanges(el, 'timeout')[0]?.startContainer.textContent).toBe('a timeout')
  })

  it('reads the query as text, not a pattern', () => {
    expect(found(scope('<p>axb a.b</p>'), 'a.b')).toEqual(['a.b'])
  })

  it('finds nothing for a blank query', () => {
    expect(findPattern('   ')).toBeNull()
    expect(findRanges(scope('<p>anything</p>'), ' ')).toEqual([])
  })

  it(`stops at ${MAX_MATCHES} matches`, () => {
    expect(findRanges(scope(`<p>${'x '.repeat(MAX_MATCHES + 5)}</p>`), 'x')).toHaveLength(
      MAX_MATCHES,
    )
  })
})

describe('storedHolds', () => {
  const call = (args: unknown, more: Partial<ToolCallPart> = {}): ToolCallPart => ({
    kind: 'tool_call',
    id: 'c1',
    name: 'Bash',
    args: typeof args === 'string' ? args : JSON.stringify(args),
    status: 'ok',
    ...more,
  })
  const reply = (parts: MessagePart[], more: Partial<Message> = {}): Message => ({
    id: 'a1',
    role: 'assistant',
    parts,
    ...more,
  })
  const holds = (message: Message, query: string) => storedHolds([message], 0, query)
  const paste = { placeholder: '[Pasted text #1]', id: 1, lines: 1, bytes: 8, text: 'a needle' }

  it('finds the query in what the host stored: text, prompts, pastes, results, thoughts and decisions', () => {
    expect(holds({ id: 'u1', role: 'user', content: 'Why the TIMEOUT?' }, 'timeout')).toBe(true)
    expect(holds({ id: 'u1', role: 'user', content: 'see paste', pastes: [paste] }, 'needle')).toBe(
      true,
    )
    expect(holds(reply([{ kind: 'text', text: 'the needle' }]), 'needle')).toBe(true)
    expect(holds(reply([{ kind: 'reasoning', text: 'think of the needle' }]), 'needle')).toBe(true)
    expect(holds(reply([call({ command: 'ls' }, { result: 'needle.ts' })]), 'needle')).toBe(true)
    const denied = { status: 'denied' as const, by: 'user' as const, note: 'not the needle' }
    expect(holds(reply([call({ command: 'rm x' }, { decision: denied })]), 'needle')).toBe(true)
    expect(holds(reply([{ kind: 'text', text: 'nothing here' }]), 'needle')).toBe(false)
  })

  it("finds it in a call's argument values as decoded, not in their keys", () => {
    expect(holds(reply([call({ command: 'grep needle' })]), 'needle')).toBe(true)
    expect(holds(reply([call({ needle: 'ls' })]), 'needle')).toBe(false)
    expect(holds(reply([call({ command: 'echo one\nneedle two' })]), 'one needle two')).toBe(true)
    expect(holds(reply([call({ quote: 'say "needle"' })]), '"needle"')).toBe(true)
    expect(holds(reply([call('not json: needle')]), 'needle')).toBe(true)
  })

  it('ignores case as Unicode folds it, and how much whitespace sits between words', () => {
    const text = (...points: number[]) => String.fromCodePoint(...points)
    // The Kelvin sign folds to k; a final sigma folds with the others.
    const kelvin = `${text(0x212a)}elvin scale`
    expect(holds(reply([{ kind: 'text', text: kelvin }]), 'kelvin')).toBe(true)
    const upper = text(0x3a3, 0x38a, 0x3a3, 0x3a5, 0x3a6, 0x39f, 0x3a3)
    const lower = text(0x3c3, 0x3af, 0x3c3, 0x3c5, 0x3c6, 0x3bf, 0x3c2)
    expect(holds(reply([{ kind: 'text', text: upper }]), lower)).toBe(true)
    expect(holds(reply([{ kind: 'text', text: 'login   test' }]), 'Login Test')).toBe(true)
    expect(holds(reply([{ kind: 'text', text: 'anything' }]), '   ')).toBe(false)
  })

  it('answers for each query, the same message asked again', () => {
    const message = reply([{ kind: 'text', text: 'the needle' }])

    expect(holds(message, 'needle')).toBe(true)
    expect(holds(message, 'haystack')).toBe(false)
    expect(holds(message, 'needle')).toBe(true)
  })

  it('holds what a run of calls ending in it holds, for a message continuing the one before', () => {
    const before = reply([{ kind: 'text', text: 'start' }, call({ command: 'grep needle' })])
    const after = reply([call({ command: 'ls' }), { kind: 'text', text: 'done' }], {
      id: 'a2',
      continues: true,
    })
    expect(storedHolds([before, after], 1, 'needle')).toBe(true)
    expect(storedHolds([before, { ...after, continues: false }], 1, 'needle')).toBe(false)
    // Text after the call ends the run there, so it isn't drawn with the message after.
    const ended = reply([call({ command: 'grep needle' }), { kind: 'text', text: 'end' }])
    expect(storedHolds([ended, after], 1, 'needle')).toBe(false)
  })
})

describe('transcriptOf', () => {
  it('is the marked messages, without the composer docked under them', () => {
    const el = scope(
      '<div role="log"><div data-transcript id="messages"></div><div data-composer-dock></div></div>',
    )
    expect(transcriptOf(el)?.id).toBe('messages')
  })

  it('is nothing before there is a transcript', () => {
    expect(transcriptOf(scope('<div></div>'))).toBeNull()
  })
})
