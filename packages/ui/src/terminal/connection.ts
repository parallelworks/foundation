/**
 * The link between a terminal view and wherever its shell runs. The view knows
 * nothing of websockets, ssh or sessions: a host passes one of these, and a
 * websocket, an ssh channel and a test double all satisfy it.
 */
export interface TerminalConnection {
  /** Sends bytes the person typed or pasted to the shell. */
  write(data: string | Uint8Array): void
  /** Tells the shell its viewport changed size. */
  resize(cols: number, rows: number): void
  /** Subscribes to the shell's output. Returns an unsubscribe function. */
  onData(handler: (data: string | Uint8Array) => void): () => void
  /** Subscribes to the shell ending. `code` is null when it did not exit on
   *  its own, such as a dropped connection or a refused sign-in. Returns an
   *  unsubscribe function. */
  onExit(handler: (code: number | null) => void): () => void
}
