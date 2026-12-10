import { describe, expect, it, vi } from 'vitest'
import {
  createResizeMessage,
  createTerminalMessage,
  decodeTerminalIdPrefix,
  encodeTerminalIdPrefix,
  framedSocketConnection,
  MESSAGE_TYPES,
} from './framing'

class FakeSocket extends EventTarget {
  readyState = 1
  binaryType = 'blob'
  readonly sent: Uint8Array[] = []

  send(data: Uint8Array) {
    this.sent.push(data)
  }

  receive(bytes: Uint8Array) {
    this.dispatchEvent(new MessageEvent('message', { data: bytes.slice().buffer }))
  }

  close() {
    this.readyState = 3
    this.dispatchEvent(new Event('close'))
  }
}

const connect = (id = 'abc', peerVersion = 2) => {
  const socket = new FakeSocket()
  const connection = framedSocketConnection(socket as unknown as WebSocket, id, peerVersion)
  return { socket, connection }
}

describe('terminal id framing', () => {
  it('writes a legacy id as its one ASCII byte', () => {
    expect([...encodeTerminalIdPrefix('3', 1)]).toEqual([0x33])
    expect(decodeTerminalIdPrefix(new Uint8Array([0x02, 0x33, 0x41]), 1)).toEqual({
      termId: '3',
      payloadStart: 2,
    })
  })

  it('length-prefixes an id at version 2 and reads it back', () => {
    const message = createTerminalMessage(MESSAGE_TYPES.TERMINAL_TEXT, 'abc', 2, 'hi')
    expect([...message.subarray(0, 5)]).toEqual([0x02, 3, 0x61, 0x62, 0x63])
    const { termId, payloadStart } = decodeTerminalIdPrefix(message, 1)
    expect(termId).toBe('abc')
    expect(new TextDecoder().decode(message.subarray(payloadStart))).toBe('hi')
  })

  it('carries a resize as JSON', () => {
    const message = createResizeMessage('abc', 2, 120, 40)
    expect(message[0]).toBe(MESSAGE_TYPES.RESIZE)
    expect(JSON.parse(new TextDecoder().decode(message.subarray(5)))).toEqual({
      cols: 120,
      rows: 40,
    })
  })
})

describe('framedSocketConnection', () => {
  it('frames what is typed and each resize for its terminal', () => {
    const { socket, connection } = connect()
    connection.write('ls\r')
    const mouse = new Uint8Array([0x1b, 0x5b, 0x4d])
    connection.write(mouse)
    connection.resize(80, 24)
    expect(socket.binaryType).toBe('arraybuffer')
    expect(socket.sent).toEqual([
      createTerminalMessage(MESSAGE_TYPES.TERMINAL_TEXT, 'abc', 2, 'ls\r'),
      createTerminalMessage(MESSAGE_TYPES.TERMINAL_TEXT, 'abc', 2, mouse),
      createResizeMessage('abc', 2, 80, 24),
    ])
  })

  it('sends nothing while the socket is not open', () => {
    const { socket, connection } = connect()
    socket.readyState = 0
    connection.write('x')
    expect(socket.sent).toEqual([])
  })

  it("passes on only its own terminal's output", () => {
    const { socket, connection } = connect()
    const output = vi.fn()
    connection.onData(output)
    socket.receive(createTerminalMessage(MESSAGE_TYPES.TERMINAL_TEXT, 'other', 2, 'not mine'))
    socket.receive(createTerminalMessage(MESSAGE_TYPES.SET_TERMINAL_TITLE, 'abc', 2, 'title'))
    socket.receive(createTerminalMessage(MESSAGE_TYPES.TERMINAL_TEXT, 'abc', 2, 'mine'))
    expect(output.mock.calls).toEqual([['mine']])
  })

  it('joins a character split across two frames', () => {
    const { socket, connection } = connect()
    const output: string[] = []
    connection.onData((data) => output.push(String(data)))
    const bytes = new TextEncoder().encode('é')
    const text = (part: Uint8Array) =>
      createTerminalMessage(MESSAGE_TYPES.TERMINAL_TEXT, 'abc', 2, part)
    socket.receive(text(bytes.subarray(0, 1)))
    socket.receive(text(bytes.subarray(1)))
    expect(output.join('')).toBe('é')
  })

  it('stops passing output on once unsubscribed', () => {
    const { socket, connection } = connect()
    const output = vi.fn()
    connection.onData(output)()
    socket.receive(createTerminalMessage(MESSAGE_TYPES.TERMINAL_TEXT, 'abc', 2, 'late'))
    expect(output).not.toHaveBeenCalled()
  })

  it('ends when the server closes its terminal, and not for another', () => {
    const { socket, connection } = connect()
    const exit = vi.fn()
    connection.onExit(exit)
    socket.receive(createTerminalMessage(MESSAGE_TYPES.CLOSE_TERMINAL, 'other', 2))
    expect(exit).not.toHaveBeenCalled()
    socket.receive(createTerminalMessage(MESSAGE_TYPES.CLOSE_TERMINAL, 'abc', 2))
    socket.close()
    expect(exit.mock.calls).toEqual([[null]])
  })

  it('ends at once on a socket that has already closed', () => {
    const { socket, connection } = connect()
    socket.readyState = 3
    const exit = vi.fn()
    connection.onExit(exit)
    expect(exit).toHaveBeenCalledWith(null)
  })
})
