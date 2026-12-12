import type { IClipboardProvider } from '@xterm/addon-clipboard'
import type { IDisposable, ITerminalInitOnlyOptions, ITerminalOptions, ITheme } from '@xterm/xterm'
import { isApplePlatform } from '../components/Kbd'
import { setClipboard, writeOnlyClipboard } from './clipboard'
import { copySelectionOnCtrlC } from './ctrlC'
import { type KittyKeyboardTracker, kittyEnterSequence, trackKittyKeyboard } from './kittyKeyboard'
import {
  ClipboardAddon,
  FitAddon,
  Unicode11Addon,
  WebglAddon,
  WebLinksAddon,
  Terminal as XtermTerminal,
} from './xterm'

/** Geist Mono first, with fallbacks for good Unicode coverage. */
export const TERMINAL_FONT_FAMILY =
  '"Geist Mono", "SF Mono", Menlo, Monaco, Consolas, "Liberation Mono", "DejaVu Sans Mono", "Courier New", monospace'

export const MIN_TERMINAL_FONT_SIZE = 8
export const MAX_TERMINAL_FONT_SIZE = 48
export const DEFAULT_TERMINAL_FONT_SIZE = 14

export function clampTerminalFontSize(size: number | string): number {
  return Math.min(
    MAX_TERMINAL_FONT_SIZE,
    Math.max(
      MIN_TERMINAL_FONT_SIZE,
      Number.parseInt(String(size), 10) || DEFAULT_TERMINAL_FONT_SIZE,
    ),
  )
}

/** What a host may change on a terminal after it is made. */
export interface TerminalAppearance {
  theme?: ITheme | undefined
  fontSize?: number | undefined
}

/** xterm's options for a terminal of this appearance. */
export function terminalOptions(
  appearance: TerminalAppearance & { fontFamily?: string | undefined } = {},
): ITerminalOptions & ITerminalInitOnlyOptions {
  return {
    cursorBlink: true,
    cursorStyle: 'bar',
    allowProposedApi: true,
    cursorWidth: 2,
    ...(appearance.theme ? { theme: appearance.theme } : {}),
    fontSize: clampTerminalFontSize(appearance.fontSize ?? DEFAULT_TERMINAL_FONT_SIZE),
    fontFamily: appearance.fontFamily ?? TERMINAL_FONT_FAMILY,
    // No smooth scrolling: it flashes the scrollback when a program switches
    // to or from the alternate buffer.
    smoothScrollDuration: 0,
    // Text below WCAG AA contrast on its background is adjusted until it
    // reads, as VS Code's terminal does by default.
    minimumContrastRatio: 4.5,
  }
}

/** Opens a link from the shell's output when it is http or https, in a new
 *  tab that cannot reach back into the page. */
export function openWebLink(uri: string): void {
  const url = webLink(uri)
  if (url) {
    window.open(url, '_blank', 'noopener,noreferrer')
  }
}

function webLink(uri: string): string | undefined {
  try {
    const url = new URL(uri)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined
  } catch {
    return undefined
  }
}

function isWindowsPlatform(): boolean {
  if (typeof navigator === 'undefined') {
    return false
  }
  const data = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
  return /Win/i.test(data?.platform || navigator.platform || navigator.userAgent)
}

export interface ShellTerminalOptions extends TerminalAppearance {
  cols?: number | undefined
  rows?: number | undefined
  fontFamily?: string | undefined
  /** What a program reaches through OSC 52. By default it may write the
   *  system clipboard and reads nothing back; `false` turns OSC 52 off. */
  clipboard?: IClipboardProvider | false | undefined
  /** Copies the selection as soon as it is made, as many terminals do. On by default. */
  copyOnSelect?: boolean | undefined
  /** The browser refused a copy, such as one made while the page had no focus. */
  onCopyFailed?: (() => void) | undefined
  /** Keys the page keeps instead of the shell, such as the host's own
   *  shortcuts: return true and xterm leaves the event to the page. */
  passThroughKey?: ((event: KeyboardEvent) => boolean) | undefined
  /** Sees each paste before xterm does. Calling `preventDefault` keeps it from
   *  the shell, so a host can send pasted files its own way. */
  onPaste?: ((event: ClipboardEvent) => void) | undefined
  /** Opens a link in the output on Cmd+click (Ctrl+click off a Mac). Only http
   *  and https links reach it; `false` leaves links as plain text. Defaults to
   *  a new tab with noopener. */
  openLink?: ((uri: string, event: MouseEvent) => void) | false | undefined
}

/**
 * xterm.js with what a shell needs in a browser: Unicode 11 widths, fitting
 * its container, links, copy and paste with the platform's keys, write-only
 * OSC 52, the kitty keyboard protocol's modified Enter, touch scrolling, and
 * the WebGL renderer where the browser has one. It knows nothing of where the
 * shell runs: what the person types comes out of `onData`, and the shell's
 * output goes in through `write`.
 */
export class ShellTerminal extends XtermTerminal {
  public fitAddon: FitAddon
  public initialized = false
  private webglAddon: WebglAddon | null = null
  private kittyKeyboard: KittyKeyboardTracker
  private viewDisposables: IDisposable[] = []
  private readonly onCopyFailed: (() => void) | undefined
  private readonly passThroughKey: ((event: KeyboardEvent) => boolean) | undefined
  private readonly onPaste: ((event: ClipboardEvent) => void) | undefined

  constructor(options: ShellTerminalOptions = {}) {
    const xtermOptions = terminalOptions(options)
    xtermOptions.cols = options.cols || 80
    xtermOptions.rows = options.rows || 24
    super(xtermOptions)
    this.onCopyFailed = options.onCopyFailed
    this.passThroughKey = options.passThroughKey
    this.onPaste = options.onPaste

    if (options.copyOnSelect !== false) {
      this.onSelectionChange(() => {
        const selection = this.getSelection()
        if (selection) {
          void this.copyToClipboard(selection)
        }
      })
    }

    // Registered before any output is written, so output replayed from a
    // running program restores the protocol state too.
    this.kittyKeyboard = trackKittyKeyboard(this)
    this.attachCustomKeyEventHandler((e) => this.handleKey(e))

    // Unicode 11 first, before anything is written or drawn, so every
    // character is measured with the right width from the start.
    this.loadAddon(new Unicode11Addon())
    this.unicode.activeVersion = '11'

    const clipboard = options.clipboard
    if (clipboard !== false) {
      this.loadAddon(
        new ClipboardAddon(
          undefined,
          clipboard ?? writeOnlyClipboard((text) => this.copyToClipboard(text)),
        ),
      )
    }

    const openLink = options.openLink
    if (openLink !== false) {
      this.loadAddon(
        new WebLinksAddon((event, uri) => {
          // Cmd+click on a Mac and Ctrl+click elsewhere, as desktop terminals
          // do: a plain click is how a person focuses the terminal or ends a
          // selection, and would open tabs they never asked for.
          if (!(isApplePlatform() ? event.metaKey : event.ctrlKey)) {
            return
          }
          const url = webLink(uri)
          if (!url) {
            return
          }
          if (openLink) {
            openLink(url, event)
          } else {
            openWebLink(url)
          }
        }),
      )
    }

    this.fitAddon = new FitAddon()
    this.loadAddon(this.fitAddon)
  }

  public override open(parent: HTMLElement): void {
    if (this.initialized) {
      return
    }
    super.open(parent)
    this.installPasteHook()
    this.installTouchScroll()
    this.initialized = true
  }

  // Browsers cap WebGL contexts per page (about 16 in Chrome) and drop the
  // oldest past that, so a host with many terminals attaches WebGL to the
  // ones on screen only; the rest draw with xterm's own renderer.
  public attachWebgl(): void {
    if (this.webglAddon || !this.initialized) {
      return
    }
    try {
      const addon = new WebglAddon()
      this.loadAddon(addon)
      addon.onContextLoss(() => this.detachWebgl())
      this.webglAddon = addon
    } catch (err) {
      console.warn('WebGL2 unavailable, falling back to the DOM renderer', err)
    }
  }

  public detachWebgl(): void {
    if (!this.webglAddon) {
      return
    }
    this.webglAddon.dispose()
    this.webglAddon = null
  }

  public fitTerminal(): void {
    if (!this.initialized) {
      return
    }
    this.fitAddon.fit()
  }

  public setAppearance(appearance: TerminalAppearance): void {
    if (appearance.theme) {
      this.options.theme = appearance.theme
    }
    if (appearance.fontSize !== undefined) {
      this.options.fontSize = clampTerminalFontSize(appearance.fontSize)
    }
  }

  /** Forgets keyboard modes a program asked for, for a shell that starts over. */
  public resetKeyboard(): void {
    this.kittyKeyboard.reset()
  }

  public override dispose(): void {
    this.detachWebgl()
    for (const disposable of this.viewDisposables) {
      disposable.dispose()
    }
    this.viewDisposables = []
    super.dispose()
  }

  protected copyToClipboard(text: string): Promise<void> {
    return setClipboard(text).catch(() => this.onCopyFailed?.())
  }

  private handleKey(e: KeyboardEvent): boolean {
    if (this.passThroughKey?.(e)) {
      return false
    }

    // Cmd+K clears the scrollback on a Mac, as Mac terminals do. Elsewhere
    // Ctrl+K stays the shell's kill-to-end-of-line.
    if (isApplePlatform() && e.metaKey && e.key === 'k') {
      e.stopPropagation()
      this.clear()
      return false
    }

    const windows = isWindowsPlatform()
    if (windows && copySelectionOnCtrlC(this, e, (text) => void this.copyToClipboard(text))) {
      return false
    }

    // Ctrl+V pastes on Windows; without this it sends a raw ^V. On a Mac
    // (Cmd+V) and Linux (Ctrl+Shift+V) the browser's own paste event does it,
    // and Ctrl+V stays the shell's literal-next-character.
    if (windows && e.type === 'keydown' && e.key === 'v' && e.ctrlKey) {
      e.preventDefault()
      navigator.clipboard
        .readText()
        .then((text) => {
          if (text) {
            this.paste(text)
          }
        })
        .catch(() => {})
      return false
    }

    // xterm's legacy encoding collapses modified enter into plain \r, so a
    // TUI that enabled the kitty keyboard protocol sees shift+enter as a
    // submit instead of a newline. Synthesize the CSI-u encoding it asked
    // for. alt+enter is left to xterm, which already encodes it as ESC CR.
    if (
      e.type === 'keydown' &&
      e.key === 'Enter' &&
      (e.shiftKey || e.ctrlKey) &&
      !e.isComposing &&
      this.kittyKeyboard.active
    ) {
      // preventDefault also suppresses the browser's keypress event for
      // this key, which would otherwise reach xterm and send a second \r.
      e.preventDefault()
      this.input(kittyEnterSequence(e))
      return false
    }

    return true
  }

  private installPasteHook(): void {
    const element = this.element
    const onPaste = this.onPaste
    if (!element || !onPaste) {
      return
    }
    // Capture, so the host sees the paste before xterm's textarea does.
    const listener = (event: ClipboardEvent) => {
      onPaste(event)
      if (event.defaultPrevented) {
        event.stopPropagation()
      }
    }
    element.addEventListener('paste', listener, { capture: true })
    this.viewDisposables.push({
      dispose: () => element.removeEventListener('paste', listener, { capture: true }),
    })
  }

  // A finger dragged over the terminal scrolls it as a wheel would: the
  // scrollback in the normal buffer, and the program's own scrolling in the
  // alternate buffer.
  private installTouchScroll(): void {
    const element = this.element
    if (!element) {
      return
    }
    const target = element.querySelector('.xterm-screen') ?? element
    let lastY: number | null = null
    const start = (event: TouchEvent) => {
      lastY = event.touches.length === 1 ? (event.touches[0]?.clientY ?? null) : null
    }
    const move = (event: TouchEvent) => {
      const touch = event.touches[0]
      if (lastY === null || !touch || event.touches.length !== 1) {
        return
      }
      const deltaY = lastY - touch.clientY
      lastY = touch.clientY
      if (deltaY === 0) {
        return
      }
      event.preventDefault()
      target.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY,
          deltaMode: WheelEvent.DOM_DELTA_PIXEL,
          clientX: touch.clientX,
          clientY: touch.clientY,
          bubbles: true,
          cancelable: true,
        }),
      )
    }
    const end = () => {
      lastY = null
    }
    element.addEventListener('touchstart', start, { passive: true })
    element.addEventListener('touchmove', move, { passive: false })
    element.addEventListener('touchend', end)
    element.addEventListener('touchcancel', end)
    this.viewDisposables.push({
      dispose: () => {
        element.removeEventListener('touchstart', start)
        element.removeEventListener('touchmove', move)
        element.removeEventListener('touchend', end)
        element.removeEventListener('touchcancel', end)
      },
    })
  }
}
