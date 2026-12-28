import { describe, expect, it } from 'vitest'
import type { ChatMessage as Message, MessagePart } from '../types'
import { replyOf, SLICE_AT, SLICE_PARTS, sliceReplies } from './replySlices'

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

// A reply of four slices and half of one more.
const HALF = Math.floor(SLICE_PARTS / 2)
const LONG = 4 * SLICE_PARTS + HALF

describe('sliceReplies', () => {
  it(`leaves a reply of up to ${SLICE_AT} parts whole, and the messages as they are`, () => {
    const messages = [prompt, reply(calls(0, SLICE_AT))]

    expect(sliceReplies(messages)).toBe(messages)
  })

  it('leaves whole a reply that ends in an answer of its own, drawn under its parts', () => {
    const messages = [prompt, reply(calls(0, 300), { content: 'All 300 files read.' })]

    expect(sliceReplies(messages)).toBe(messages)
  })

  it('keeps the row a reply had on its first slice alone, so no two share one', () => {
    const rows = sliceReplies([reply(calls(0, LONG), { rowId: 'own-1' })]).map(
      (m) => m.rowId ?? m.id,
    )

    expect(rows[0]).toBe('own-1')
    expect(new Set(rows).size).toBe(rows.length)
  })

  it(`cuts a longer reply every ${SLICE_PARTS} parts, each slice continuing the one before`, () => {
    const whole = reply(calls(0, LONG))

    const drawn = sliceReplies([prompt, whole])

    expect(drawn.map((m) => m.id)).toEqual(['u1', 'a1', 'a1::1', 'a1::2', 'a1::3', 'a1::4'])
    expect(drawn.slice(1).map((m) => m.parts?.length)).toEqual([
      SLICE_PARTS,
      SLICE_PARTS,
      SLICE_PARTS,
      SLICE_PARTS,
      HALF,
    ])
    // Each slice after the first continues the one before; the prompt and the first don't.
    expect(drawn.map((m) => !!m.continues)).toEqual([false, false, true, true, true, true])
    expect(drawn.slice(1).flatMap((m) => m.parts)).toEqual(whole.parts)
    expect(drawn.slice(1).every((m) => replyOf(m) === whole)).toBe(true)
    expect(replyOf(prompt)).toBe(prompt)
  })

  it("keeps a reply's own continuation, and says what it ended with only under its last slice", () => {
    const whole = reply(calls(0, LONG), { continues: true, error: 'Rate limited', stopped: true })

    const slices = sliceReplies([whole])
    const last = slices.at(-1)

    expect(slices[0]?.continues).toBe(true)
    expect(slices.slice(0, -1).map((m) => [m.error, m.stopped])).toEqual(
      Array(4).fill([undefined, undefined]),
    )
    expect([last?.error, last?.stopped]).toEqual(['Rate limited', true])
  })

  it('keeps an approval in the slice of the call it answers', () => {
    const asked: MessagePart = {
      kind: 'approval',
      id: `call-${SLICE_PARTS - 1}`,
      approvalKind: 'confirm',
      toolName: 'ReadFile',
    }
    const whole = reply([...calls(0, SLICE_PARTS), asked, ...calls(SLICE_PARTS, LONG)])

    const [first, second] = sliceReplies([whole])

    expect(first?.parts?.at(-1)).toBe(asked)
    expect(second?.parts?.[0]).toBe(whole.parts?.[SLICE_PARTS + 1])
  })

  it('gives the same slices for the same reply, and keeps those before its last as it grows', () => {
    const parts = calls(0, LONG)
    const whole = reply(parts)
    const before = sliceReplies([whole])

    const again = sliceReplies([whole])
    expect(again.every((m, i) => m === before[i])).toBe(true)
    const grown = sliceReplies([reply([...parts, ...calls(LONG, LONG + SLICE_PARTS)])])

    expect(grown.slice(0, 4).every((m, i) => m === before[i])).toBe(true)
    expect(grown[4]).not.toBe(before[4])
    expect(grown[4]?.parts).toHaveLength(SLICE_PARTS)
    expect(grown[5]?.parts).toHaveLength(HALF)
    expect(replyOf(grown[0] as Message).parts).toHaveLength(LONG + SLICE_PARTS)
  })

  it('keeps no slice of another reply that starts with the same part', () => {
    const parts = calls(0, LONG)
    const first = sliceReplies([reply(parts)])

    const other = sliceReplies([reply(parts, { id: 'a2' })])

    expect(other.map((m) => m.id)).toEqual(['a2', 'a2::1', 'a2::2', 'a2::3', 'a2::4'])
    expect(other[0]).not.toBe(first[0])
  })
})
