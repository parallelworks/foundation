import type { IDisposable, ITerminalAddon, Terminal } from '@xterm/xterm'
import type { TerminalConnection } from './connection'

/*
 * A binary websocket framing that carries many terminals over one socket:
 * [type:1][terminal id][payload]. A server that speaks it can back the
 * Terminal view through `framedSocketConnection`, or an xterm directly
 * through `AttachAddon`.
 */

export function createMessageArray(
  mt?: number,
  data: string | number = '',
): Uint8Array<ArrayBuffer> {
  let encoded: Uint8Array
  if (typeof data === 'string') {
    encoded = new TextEncoder().encode(data)
  } else if (typeof data === 'number') {
    encoded = new Uint8Array([data])
  } else {
    throw new Error('Invalid data type')
  }
  const prefixArr: number[] = []
  if (mt !== undefined) {
    prefixArr.push(mt)
  }
  const mtArray = new Uint8Array(prefixArr)
  const buffer = new Uint8Array(mtArray.length + encoded.length)
  buffer.set(mtArray)
  buffer.set(encoded, mtArray.length)
  return buffer
}

export interface ICreateTerminalMessage {
  command?: string
  args?: string[]
  closeOnExit?: boolean
  remoteHost?: string
  tabId?: string
  cols?: number
  rows?: number
  terminalTheme?: string
}

export interface IGetTerminalResponse {
  id: string
  data: string
  size: {
    cols: number
    rows: number
  }
  command?: string
  args?: string[]
  remoteHost?: string
  title?: string
  tabId?: string
  terminalTheme?: string
  createdAt?: string
}

/** The framing's message types. A server may use the gaps for its own. */
export const MESSAGE_TYPES = {
  DISCONNECT_WEBSOCKET: 0x00,
  RESIZE: 0x01,
  TERMINAL_TEXT: 0x02, // Input/output to terminal
  GET_ALL_TERMINALS: 0x03,
  GET_TERMINAL: 0x04,
  CREATE_TERMINAL: 0x05,
  PASTE_IMAGE: 0x06,
  CLOSE_TERMINAL: 0x07,
  EXPECTED_TERMINALS: 0x08,
  // Cannot be changed, part of websocket protocol
  PING_MESSAGE: 0x09,
  PONG_MESSAGE: 0x0a,
  VERIFY_CONNECTED: 0x0b,
  VERIFY_DISCONNECTED: 0x0c,
  SET_TERMINAL_TITLE: 0x0f,
  // HELLO: payload is a single byte = peer's protocol version. Both sides
  // send this immediately on connect; receiving it lifts the connection
  // from legacy (v1) to length-prefixed (v2) terminal id encoding. An old
  // peer never sends HELLO, so the connection stays in v1.
  HELLO: 0x10,
  SET_TERMINAL_THEME: 0x11,
} as const

// PROTOCOL_VERSION is the wire format this client speaks.
// v1 (legacy): single-byte ASCII terminal ids, capped at 9 terminals.
// v2: length-prefixed ids, no practical cap.
export const PROTOCOL_VERSION = 2

export const MAX_PASTE_IMAGE_BYTES = 5 * 1024 * 1024

// encodeTerminalIdPrefix returns the wire bytes for a terminal id at the
// given peer version. v1 always emits a single ASCII byte (legacy callers
// must pass single-character ids); v2 always emits a length-prefixed form.
export function encodeTerminalIdPrefix(terminalId: string, peerVersion: number): Uint8Array {
  const idBytes = new TextEncoder().encode(terminalId)
  if (peerVersion < 2) {
    return idBytes
  }
  const buf = new Uint8Array(1 + idBytes.length)
  buf[0] = idBytes.length
  buf.set(idBytes, 1)
  return buf
}

// decodeTerminalIdPrefix reads a terminal id from `data` starting at `offset`
// and returns the decoded id plus the offset where the payload begins.
// Accepts either the legacy single-byte form or the length-prefixed form.
// Auto-detects: ASCII '0'-'9' (48-57) signals legacy; smaller bytes are
// length prefixes. The two ranges don't overlap so detection is unambiguous.
export function decodeTerminalIdPrefix(
  data: Uint8Array,
  offset: number,
): { termId: string; payloadStart: number } {
  const first = data[offset] ?? 0
  if (first >= 0x30 && first <= 0x39) {
    return {
      termId: String.fromCharCode(first),
      payloadStart: offset + 1,
    }
  }
  const termId = new TextDecoder().decode(data.subarray(offset + 1, offset + 1 + first))
  return { termId, payloadStart: offset + 1 + first }
}

// createTerminalMessage builds [msgType:1][id (v1 or v2 framing)][payload...].
export function createTerminalMessage(
  mt: number,
  terminalId: string,
  peerVersion: number,
  payload: string | Uint8Array = '',
): Uint8Array<ArrayBuffer> {
  const idPrefix = encodeTerminalIdPrefix(terminalId, peerVersion)
  const payloadBytes = typeof payload === 'string' ? new TextEncoder().encode(payload) : payload
  const out = new Uint8Array(1 + idPrefix.length + payloadBytes.length)
  out[0] = mt
  out.set(idPrefix, 1)
  out.set(payloadBytes, 1 + idPrefix.length)
  return out
}

export function createResizeMessage(
  terminalId: string,
  peerVersion: number,
  cols: number,
  rows: number,
): Uint8Array<ArrayBuffer> {
  return createTerminalMessage(
    MESSAGE_TYPES.RESIZE,
    terminalId,
    peerVersion,
    JSON.stringify({ cols, rows }),
  )
}

export function createPasteImageMessage(
  terminalId: string,
  peerVersion: number,
  mime: string,
  image: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const mimeBytes = new TextEncoder().encode(mime)
  if (mimeBytes.length > 0xffff) {
    throw new Error('Image MIME type is too long')
  }
  const payload = new Uint8Array(2 + mimeBytes.length + image.length)
  payload[0] = (mimeBytes.length >> 8) & 0xff
  payload[1] = mimeBytes.length & 0xff
  payload.set(mimeBytes, 2)
  payload.set(image, 2 + mimeBytes.length)
  return createTerminalMessage(MESSAGE_TYPES.PASTE_IMAGE, terminalId, peerVersion, payload)
}

export function sendTextToWS(
  socket: WebSocket | null,
  terminalId: string,
  peerVersion: number,
  text: string,
) {
  sendDataToWS(
    socket,
    createTerminalMessage(MESSAGE_TYPES.TERMINAL_TEXT, terminalId, peerVersion, text),
  )
}

// Data sent while the socket is not open is dropped: the server replays the
// terminal's output when it attaches again, and input typed into a socket
// that is down has nowhere to go.
export function sendDataToWS(socket: WebSocket | null, data: Uint8Array<ArrayBuffer>) {
  if (socket?.readyState !== 1) {
    return
  }
  socket.send(data)
}

/** Reads one terminal's output out of the socket's messages, decoding UTF-8
 *  split across frames. Returns a function that removes the listener. */
function onTerminalText(
  socket: WebSocket,
  id: string,
  handler: (text: string) => void,
): IDisposable {
  // A streaming decoder buffers a multi-byte sequence split across messages
  // and completes it with the next chunk, instead of emitting U+FFFD.
  const decoder = new TextDecoder('utf-8', { fatal: false })
  return addSocketListener(socket, 'message', (ev) => {
    if (!(ev.data instanceof ArrayBuffer)) {
      return
    }
    const data = new Uint8Array(ev.data)
    // [msgType:1][id (legacy 1B or length-prefixed)][payload:rest].
    // Parse the header as raw bytes so the streaming decoder doesn't mix
    // header bytes into the terminal output's UTF-8 state.
    if (data[0] !== MESSAGE_TYPES.TERMINAL_TEXT) {
      return
    }
    const { termId, payloadStart } = decodeTerminalIdPrefix(data, 1)
    if (termId !== id) {
      return
    }
    handler(decoder.decode(data.subarray(payloadStart), { stream: true }))
  })
}

export class AttachAddon implements ITerminalAddon {
  private _socket: WebSocket
  private _id: string
  private _peerVersion: number

  private _disposables: IDisposable[] = []

  constructor(socket: WebSocket, id: string, peerVersion: number) {
    this._socket = socket
    this._id = id
    this._peerVersion = peerVersion
    // always set binary type to arraybuffer, we do not handle blobs
    this._socket.binaryType = 'arraybuffer'
  }

  public activate(terminal: Terminal): void {
    this._disposables.push(onTerminalText(this._socket, this._id, (text) => terminal.write(text)))

    this._disposables.push(
      terminal.onData((data) => sendTextToWS(this._socket, this._id, this._peerVersion, data)),
    )

    this._disposables.push(addSocketListener(this._socket, 'close', () => this.dispose()))
    this._disposables.push(addSocketListener(this._socket, 'error', () => this.dispose()))
    this._disposables.push(
      terminal.onResize(({ cols, rows }) => {
        sendDataToWS(this._socket, createResizeMessage(this._id, this._peerVersion, cols, rows))
      }),
    )
  }

  public dispose(): void {
    for (const d of this._disposables) {
      d.dispose()
    }
    this._disposables = []
  }
}

/**
 * One terminal on a socket that speaks this framing, as the Terminal view's
 * connection. The terminal ends, with no exit code, when the server sends
 * CLOSE_TERMINAL for it or the socket closes. The socket stays the host's:
 * this never opens or closes it, and never answers its pings.
 */
export function framedSocketConnection(
  socket: WebSocket,
  id: string,
  peerVersion: number,
): TerminalConnection {
  socket.binaryType = 'arraybuffer'
  return {
    write(data) {
      const message = createTerminalMessage(MESSAGE_TYPES.TERMINAL_TEXT, id, peerVersion, data)
      sendDataToWS(socket, message)
    },
    resize(cols, rows) {
      sendDataToWS(socket, createResizeMessage(id, peerVersion, cols, rows))
    },
    onData(handler) {
      const listener = onTerminalText(socket, id, handler)
      return () => listener.dispose()
    },
    onExit(handler) {
      let ended = false
      const end = () => {
        if (!ended) {
          ended = true
          handler(null)
        }
      }
      const closed = addSocketListener(socket, 'close', end)
      const removed = addSocketListener(socket, 'message', (ev) => {
        if (!(ev.data instanceof ArrayBuffer)) {
          return
        }
        const data = new Uint8Array(ev.data)
        if (
          data[0] === MESSAGE_TYPES.CLOSE_TERMINAL &&
          decodeTerminalIdPrefix(data, 1).termId === id
        ) {
          end()
        }
      })
      // CLOSED, by number: the constant is not on every runtime's WebSocket.
      if (socket.readyState === 3) {
        end()
      }
      return () => {
        closed.dispose()
        removed.dispose()
      }
    },
  }
}

function addSocketListener<K extends keyof WebSocketEventMap>(
  socket: WebSocket,
  type: K,
  handler: (this: WebSocket, ev: WebSocketEventMap[K]) => void,
): IDisposable {
  socket.addEventListener(type, handler)
  return {
    dispose: () => socket.removeEventListener(type, handler),
  }
}
