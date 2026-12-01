import { describe, expect, it } from 'vitest'
import type { ChatMessage as Message, MessagePart } from '../types'
import { laterSlice, replyOf, SLICE_AT, SLICE_PARTS, sliceReplies } from './replySlices'

const call = (i: number): MessagePart => ({
  kind: 'tool_call',
  id: `call-${i}`,
  name: 'ReadFile',
  args: JSON.stringify({ path: `file-${i}.ts` }),
  status: 'ok',
  result: 'ok',
})

const calls = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => call(from + i))

const prompt: Message = { id: 'u1', role: 'user', content: 'Read the whole package.' }

function reply(parts: MessagePart[], more: Partial<Message> = {}): Message {
  return { id: 'a1', role: 'assistant', parts, ...more }
}

describe('sliceReplies', () => {
  it(`leaves a reply of up to ${SLICE_AT} parts whole, and the messages as they are`, () => {
    const messages = [prompt, reply(calls(0, SLICE_AT))]

    expect(sliceReplies(messages)).toBe(messages)
  })

  it('leaves whole a reply that ends in an answer of its own, drawn under its parts', () => {
    const messages = [prompt, reply(calls(0, 300), { content: 'All 300 files read.' })]

    expect(sliceReplies(messages)).toBe(messages)
  })

  it(`cuts a longer reply every ${SLICE_PARTS} parts, each slice continuing the one before`, () => {
    const whole = reply(calls(0, 230))

    const drawn = sliceReplies([prompt, whole])

    expect(drawn.map((m) => m.id)).toEqual(['u1', 'a1', 'a1::1', 'a1::2', 'a1::3', 'a1::4'])
    expect(drawn.slice(1).map((m) => m.parts?.length)).toEqual([50, 50, 50, 50, 30])
    expect(drawn.slice(1).map((m) => !!m.continues)).toEqual([false, true, true, true, true])
    expect(drawn.slice(1).flatMap((m) => m.parts)).toEqual(whole.parts)
    expect(drawn.slice(1).every((m) => replyOf(m) === whole)).toBe(true)
    expect(drawn.map(laterSlice)).toEqual([false, false, true, true, true, true])
    expect(replyOf(prompt)).toBe(prompt)
  })

  it("keeps a reply's own continuation, and says what it ended with only under its last slice", () => {
    const whole = reply(calls(0, 120), { continues: true, error: 'Rate limited', stopped: true })

    const [first, second, last] = sliceReplies([whole])

    expect(first?.continues).toBe(true)
    expect([first, second].map((m) => [m?.error, m?.stopped])).toEqual([
      [undefined, undefined],
      [undefined, undefined],
    ])
    expect([last?.error, last?.stopped]).toEqual(['Rate limited', true])
  })

  it('keeps an approval in the slice of the call it answers', () => {
    const asked: MessagePart = {
      kind: 'approval',
      id: 'call-49',
      approvalKind: 'confirm',
      toolName: 'ReadFile',
    }
    const whole = reply([...calls(0, 50), asked, ...calls(50, 150)])

    const [first, second] = sliceReplies([whole])

    expect(first?.parts?.at(-1)).toBe(asked)
    expect(second?.parts?.[0]).toBe(whole.parts?.[51])
  })

  it('gives the same slices for the same reply, and keeps those before its last as it grows', () => {
    const parts = calls(0, 230)
    const whole = reply(parts)
    const before = sliceReplies([whole])

    const again = sliceReplies([whole])
    expect(again.every((m, i) => m === before[i])).toBe(true)
    const grown = sliceReplies([reply([...parts, ...calls(230, 260)])])

    expect(grown.slice(0, 4).every((m, i) => m === before[i])).toBe(true)
    expect(grown[4]).not.toBe(before[4])
    expect(grown[4]?.parts).toHaveLength(50)
    expect(grown[5]?.parts).toHaveLength(10)
    expect(replyOf(grown[0] as Message).parts).toHaveLength(260)
  })

  it('keeps no slice of another reply that starts with the same part', () => {
    const parts = calls(0, 230)
    const first = sliceReplies([reply(parts)])

    const other = sliceReplies([reply(parts, { id: 'a2' })])

    expect(other.map((m) => m.id)).toEqual(['a2', 'a2::1', 'a2::2', 'a2::3', 'a2::4'])
    expect(other[0]).not.toBe(first[0])
  })
})
