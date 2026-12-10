import type { TerminalConnection } from '../terminal/connection'

export interface FakeShell extends TerminalConnection {
  /** Everything the view sent, in order. */
  readonly sent: (string | Uint8Array)[]
  /** Every size the view reported. */
  readonly sizes: [number, number][]
  /** Writes output as the shell would. */
  emit(data: string): void
  /** Ends the shell. */
  end(code: number | null): void
}

const PROMPT = '\x1b[32mdemo\x1b[0m:\x1b[34m~\x1b[0m$ '

const COLORS = [
  'Colors:',
  ...['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'].map(
    (name, i) => `  \x1b[3${i}m${name.padEnd(8)}\x1b[0m  \x1b[9${i}mbright ${name}\x1b[0m`,
  ),
  '  \x1b[1mbold\x1b[0m  \x1b[2mdim\x1b[0m  \x1b[4munderline\x1b[0m  https://example.com',
].join('\r\n')

/**
 * A pretend shell for stories and tests: it echoes what is typed, answers
 * `colors` with a color table, `exit` by exiting, and anything else by saying
 * it ran nothing. It knows Backspace and Enter, which is all a story needs.
 */
export function fakeShell(
  options: { banner?: string | undefined; ended?: number | null | undefined } = {},
): FakeShell {
  const outputs = new Set<(data: string | Uint8Array) => void>()
  const exits = new Set<(code: number | null) => void>()
  const sent: (string | Uint8Array)[] = []
  const sizes: [number, number][] = []
  let backlog = `${options.banner ?? 'A pretend shell. Try `colors` or `exit`.'}\r\n${PROMPT}`
  let line = ''
  let exitCode: number | null | undefined = options.ended

  const emit = (data: string) => {
    if (outputs.size === 0) {
      backlog += data
      return
    }
    for (const handler of outputs) {
      handler(data)
    }
  }
  const end = (code: number | null) => {
    if (exitCode !== undefined) {
      return
    }
    exitCode = code
    for (const handler of exits) {
      handler(code)
    }
  }
  const run = (command: string) => {
    if (command === 'colors') {
      emit(`${COLORS}\r\n`)
    } else if (command === 'exit') {
      emit('logout\r\n')
      end(0)
      return
    } else if (command) {
      emit(`${command}: nothing runs here\r\n`)
    }
    emit(PROMPT)
  }

  return {
    sent,
    sizes,
    emit,
    end,
    write(data) {
      sent.push(data)
      if (typeof data !== 'string' || exitCode !== undefined) {
        return
      }
      for (const char of data) {
        if (char === '\r') {
          emit('\r\n')
          const command = line.trim()
          line = ''
          run(command)
        } else if (char === '\x7f') {
          if (line) {
            line = line.slice(0, -1)
            emit('\b \b')
          }
        } else if (char >= ' ') {
          line += char
          emit(char)
        }
      }
    },
    resize(cols, rows) {
      sizes.push([cols, rows])
    },
    onData(handler) {
      outputs.add(handler)
      if (backlog) {
        handler(backlog)
        backlog = ''
      }
      return () => outputs.delete(handler)
    },
    onExit(handler) {
      exits.add(handler)
      if (exitCode !== undefined) {
        handler(exitCode)
      }
      return () => exits.delete(handler)
    },
  }
}
