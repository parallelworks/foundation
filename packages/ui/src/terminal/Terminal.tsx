import type { ITerminalAddon, ITheme } from '@xterm/xterm'
import { type ReactNode, type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Button } from '../components/Button'
import { useStrings } from '../components/Provider'
import { cx } from '../cx'
import type { TerminalConnection } from './connection'
import { openWebLink, ShellTerminal, type ShellTerminalOptions } from './ShellTerminal'
import { readTerminalTheme } from './theme'

/** What a host can do with a mounted terminal. */
export interface TerminalHandle {
  /** The xterm instance, once mounted. */
  readonly terminal: ShellTerminal | null
  focus(): void
  /** Clears the scrollback, keeping the prompt line. */
  clear(): void
  /** Fits the terminal to its container now, instead of on the next resize. */
  fit(): void
}

export interface TerminalProps
  extends Pick<
    ShellTerminalOptions,
    | 'clipboard'
    | 'copyOnSelect'
    | 'fontFamily'
    | 'openLink'
    | 'onCopyFailed'
    | 'passThroughKey'
    | 'onPaste'
  > {
  /** Where the shell runs. A new connection keeps the scrollback and starts a new session
   *  below it. */
  connection: TerminalConnection
  /** The shell has not answered yet. */
  connecting?: boolean | undefined
  /** Shown while connecting, in place of the default text. */
  connectingText?: ReactNode
  /** Shown once the shell has ended, in place of the default text, such as why it could not
   *  open. */
  closedText?: ReactNode
  /** Offers Reconnect once the shell has ended. The host passes a new connection to reconnect. */
  onReconnect?: (() => void) | undefined
  /** Draws the terminal in this scheme whatever the page's is, for tokens written for both
   *  modes as `light-dark()`, such as `themeStylesheet` with a light and a dark scheme. It
   *  follows the page by default. */
  colorScheme?: 'light' | 'dark' | undefined
  /** xterm colors laid over the ones from the package's tokens. */
  theme?: ITheme | undefined
  fontSize?: number | undefined
  /** Draws with WebGL where the browser has it. Turn it off for terminals out of sight, since
   *  browsers cap WebGL contexts per page. On by default. */
  webgl?: boolean | undefined
  /** Takes the keyboard when mounted and whenever this turns true. */
  autoFocus?: boolean | undefined
  /** More xterm addons, made for each terminal, such as one that draws images. */
  addons?: (() => ITerminalAddon[]) | undefined
  /** The title the shell sets for itself, through OSC 0 or 2. */
  onTitleChange?: ((title: string) => void) | undefined
  ref?: Ref<TerminalHandle> | undefined
  className?: string | undefined
}

type Exit = { code: number | null }

/**
 * A shell's terminal over a connection the host supplies: xterm.js fitted to
 * its container, colored from the package's tokens in light and dark, with
 * the connecting, ended and reconnect states. Tabs, titles and the window
 * around it stay with the host, and so does the server that runs the shell.
 *
 * Options that shape xterm itself (clipboard, copyOnSelect, fontFamily,
 * openLink and addons) are read when the terminal is made; the rest follow
 * their props.
 */
export function Terminal({
  connection,
  connecting,
  connectingText,
  closedText,
  onReconnect,
  colorScheme,
  theme,
  fontSize,
  webgl = true,
  autoFocus,
  addons,
  onTitleChange,
  ref,
  className,
  clipboard,
  copyOnSelect,
  fontFamily,
  openLink,
  onCopyFailed,
  passThroughKey,
  onPaste,
}: TerminalProps) {
  const { terminal: t } = useStrings()
  const rootRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<ShellTerminal | null>(null)
  const [exit, setExit] = useState<Exit | null>(null)

  // Callbacks the terminal calls long after it is made, kept current.
  const latest = useRef({ onCopyFailed, passThroughKey, onPaste, onTitleChange, openLink })
  latest.current = { onCopyFailed, passThroughKey, onPaste, onTitleChange, openLink }
  // What the terminal is made with, read once.
  const initial = useRef({ clipboard, copyOnSelect, fontFamily, fontSize, addons, theme })

  useImperativeHandle(
    ref,
    () => ({
      get terminal() {
        return termRef.current
      },
      focus: () => termRef.current?.focus(),
      clear: () => termRef.current?.clear(),
      fit: () => termRef.current?.fitTerminal(),
    }),
    [],
  )

  useEffect(() => {
    const host = hostRef.current
    const root = rootRef.current
    if (!host || !root) {
      return
    }
    const made = initial.current
    const term = new ShellTerminal({
      clipboard: made.clipboard,
      copyOnSelect: made.copyOnSelect,
      fontFamily: made.fontFamily,
      fontSize: made.fontSize,
      theme: { ...readTerminalTheme(root), ...made.theme },
      onCopyFailed: () => latest.current.onCopyFailed?.(),
      passThroughKey: (event) => latest.current.passThroughKey?.(event) ?? false,
      onPaste: (event) => latest.current.onPaste?.(event),
      openLink:
        latest.current.openLink === false
          ? false
          : (uri, event) => {
              const open = latest.current.openLink
              if (open) {
                open(uri, event)
              } else {
                openWebLink(uri)
              }
            },
    })
    for (const addon of made.addons?.() ?? []) {
      term.loadAddon(addon)
    }
    const title = term.onTitleChange((value) => latest.current.onTitleChange?.(value))
    term.open(host)
    termRef.current = term
    term.fitTerminal()

    let frame = 0
    const refit = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        try {
          term.fitTerminal()
        } catch {
          // Not laid out yet, such as inside a hidden tab; the next resize fits it.
        }
      })
    }
    const observer = new ResizeObserver(refit)
    observer.observe(host)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      title.dispose()
      termRef.current = null
      term.dispose()
    }
  }, [])

  useEffect(() => {
    const term = termRef.current
    if (!term) {
      return
    }
    setExit(null)
    // A new connection is a new shell, which has asked for no keyboard modes yet.
    term.resetKeyboard()
    const output = connection.onData((data) => term.write(data))
    const input = term.onData((data) => connection.write(data))
    // Mouse reports in the legacy encoding are bytes, not text.
    const binary = term.onBinary((data) =>
      connection.write(Uint8Array.from(data, (char) => char.charCodeAt(0) & 0xff)),
    )
    const resize = term.onResize(({ cols, rows }) => connection.resize(cols, rows))
    const ended = connection.onExit((code) => setExit({ code }))
    connection.resize(term.cols, term.rows)
    return () => {
      output()
      input.dispose()
      binary.dispose()
      resize.dispose()
      ended()
    }
  }, [connection])

  // The colors follow the tokens: the scheme and theme props, and whatever
  // the host changes on the page's root, such as its light or dark mode.
  // biome-ignore lint/correctness/useExhaustiveDependencies: colorScheme changes what the tokens resolve to
  useEffect(() => {
    const root = rootRef.current
    if (!root) {
      return
    }
    const apply = () =>
      termRef.current?.setAppearance({ theme: { ...readTerminalTheme(root), ...theme } })
    apply()
    const observer = new MutationObserver(apply)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-theme'],
    })
    const media =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : undefined
    media?.addEventListener('change', apply)
    return () => {
      observer.disconnect()
      media?.removeEventListener('change', apply)
    }
  }, [colorScheme, theme])

  useEffect(() => {
    const term = termRef.current
    if (!term || fontSize === undefined) {
      return
    }
    term.setAppearance({ fontSize })
    const frame = requestAnimationFrame(() => {
      try {
        term.fitTerminal()
      } catch {
        // Not laid out yet.
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [fontSize])

  useEffect(() => {
    if (webgl) {
      termRef.current?.attachWebgl()
    } else {
      termRef.current?.detachWebgl()
    }
  }, [webgl])

  useEffect(() => {
    if (autoFocus) {
      termRef.current?.focus()
    }
  }, [autoFocus])

  let cover: ReactNode = null
  if (exit) {
    cover = (
      <div className="pw-terminal-cover" role="status">
        <p>{closedText ?? (exit.code === null ? t.ended : t.exited(exit.code))}</p>
        {onReconnect && (
          <Button variant="outline" size="sm" onClick={onReconnect}>
            {t.reconnect}
          </Button>
        )}
      </div>
    )
  } else if (connecting) {
    cover = (
      <div className="pw-terminal-cover" role="status">
        <span className="pw-terminal-pulse" aria-hidden="true" />
        <p>{connectingText ?? t.connecting}</p>
      </div>
    )
  }

  return (
    <div
      ref={rootRef}
      className={cx('pw-terminal', className)}
      data-color-scheme={colorScheme}
      style={colorScheme ? { colorScheme } : undefined}
    >
      <div ref={hostRef} className="pw-terminal-host" />
      {cover}
    </div>
  )
}
