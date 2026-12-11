import type { ITheme } from '@xterm/xterm'

type ColorKey = Exclude<keyof ITheme, 'extendedAnsi'>

// Each xterm color and the custom property terminal.css derives it from. The
// properties sit on the terminal's root, so a host restyles one terminal, or
// all of them, by setting them in its own CSS.
const SLOTS: [ColorKey, string][] = [
  ['background', '--terminal-background'],
  ['foreground', '--terminal-foreground'],
  ['cursor', '--terminal-cursor'],
  ['cursorAccent', '--terminal-background'],
  ['selectionBackground', '--terminal-selection'],
  ['black', '--terminal-black'],
  ['red', '--terminal-red'],
  ['green', '--terminal-green'],
  ['yellow', '--terminal-yellow'],
  ['blue', '--terminal-blue'],
  ['magenta', '--terminal-magenta'],
  ['cyan', '--terminal-cyan'],
  ['white', '--terminal-white'],
  ['brightBlack', '--terminal-bright-black'],
  ['brightRed', '--terminal-bright-red'],
  ['brightGreen', '--terminal-bright-green'],
  ['brightYellow', '--terminal-bright-yellow'],
  ['brightBlue', '--terminal-bright-blue'],
  ['brightMagenta', '--terminal-bright-magenta'],
  ['brightCyan', '--terminal-bright-cyan'],
  ['brightWhite', '--terminal-bright-white'],
]

let canvas: CanvasRenderingContext2D | null | undefined

// xterm parses only hex, rgb() and rgba() without a canvas of its own, and
// drops a translucent color in any other form. Computed colors come back as
// color(srgb …) for color-mix() and color(display-p3 …) on wide-gamut
// screens, so each is drawn once and read back as rgba().
function toRgba(color: string): string {
  if (/^(#|rgba?\()/.test(color)) {
    return color
  }
  if (canvas === undefined) {
    try {
      const element = document.createElement('canvas')
      element.width = 1
      element.height = 1
      canvas = element.getContext('2d', { willReadFrequently: true })
      if (canvas) {
        canvas.globalCompositeOperation = 'copy'
      }
    } catch {
      canvas = null
    }
  }
  if (!canvas) {
    return color
  }
  canvas.fillStyle = color
  canvas.fillRect(0, 0, 1, 1)
  const [r = 0, g = 0, b = 0, a = 255] = canvas.getImageData(0, 0, 1, 1).data
  return a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`
}

// Whether text reads better in white than in black on an rgb()/rgba() color,
// the test the theme module uses for a dark color.
function isDark(color: string): boolean {
  const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map(Number)
  const lin = (c: number) =>
    c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4
  const luminance = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
  return 1.05 / (luminance + 0.05) >= (luminance + 0.05) / 0.05
}

/**
 * The xterm theme for a terminal's root element: the `--terminal-*` properties
 * terminal.css derives from the package's tokens, resolved in the element's
 * own color-scheme. A property the page never defined is left to xterm's
 * default, so a host without terminal.css still gets a readable terminal.
 */
export function readTerminalTheme(element: HTMLElement): ITheme {
  const theme: ITheme = {}
  const defined = getComputedStyle(element)
  const probe = document.createElement('span')
  probe.style.display = 'none'
  element.appendChild(probe)
  try {
    const style = getComputedStyle(probe)
    for (const [key, slot] of SLOTS) {
      let property = slot
      // Black and white depend on the background just read, unless the host
      // set them.
      if (
        (key === 'black' || key === 'white') &&
        !defined.getPropertyValue(slot).trim() &&
        theme.background
      ) {
        property = `${slot}${isDark(theme.background) ? '-on-dark' : '-on-light'}`
      }
      if (!defined.getPropertyValue(property).trim()) {
        continue
      }
      // A color property resolves var() and light-dark() to one color,
      // which a custom property read directly does not.
      probe.style.color = `var(${property})`
      const color = style.color
      if (color) {
        theme[key] = toRgba(color)
      }
    }
  } finally {
    probe.remove()
  }
  // Each bright color the host did not set is its color a third of the way
  // to white, so bright is lighter on any background.
  for (const name of ANSI) {
    const bright = `bright${name[0]?.toUpperCase()}${name.slice(1)}` as ColorKey
    const color = theme[name]
    if (theme[bright] === undefined && color) {
      theme[bright] = lighter(color)
    }
  }
  return theme
}

const ANSI = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'] as const

function lighter(color: string): string {
  const [r = 0, g = 0, b = 0, a] = (color.match(/[\d.]+/g) ?? []).map(Number)
  const up = (c: number) => Math.round(c + (255 - c) / 3)
  return a === undefined
    ? `rgb(${up(r)}, ${up(g)}, ${up(b)})`
    : `rgba(${up(r)}, ${up(g)}, ${up(b)}, ${a})`
}
