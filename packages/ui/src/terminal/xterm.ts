// xterm and its addons ship an ES module beside a CommonJS `main`, with no
// `exports` map. Bundlers pick the ES module through `module`, but Node (a
// host's tests, a server render) loads the CommonJS bundle, whose named
// exports it cannot see, so `import { Terminal } from '@xterm/xterm'` fails
// there. The .mjs files load everywhere and are the ones bundlers already use,
// so a host that imports xterm itself still gets the same copy. Each is typed
// as its package's own declaration, so nothing outside this file names a path
// inside a package.
import type * as Clipboard from '@xterm/addon-clipboard'
import * as clipboardModule from '@xterm/addon-clipboard/lib/addon-clipboard.mjs'
import type * as Fit from '@xterm/addon-fit'
import * as fitModule from '@xterm/addon-fit/lib/addon-fit.mjs'
import type * as Unicode11 from '@xterm/addon-unicode11'
import * as unicode11Module from '@xterm/addon-unicode11/lib/addon-unicode11.mjs'
import type * as WebLinks from '@xterm/addon-web-links'
import * as webLinksModule from '@xterm/addon-web-links/lib/addon-web-links.mjs'
import type * as Webgl from '@xterm/addon-webgl'
import * as webglModule from '@xterm/addon-webgl/lib/addon-webgl.mjs'
import type * as Xterm from '@xterm/xterm'
import * as xtermModule from '@xterm/xterm/lib/xterm.mjs'

export const Terminal: typeof Xterm.Terminal = xtermModule.Terminal
export type Terminal = Xterm.Terminal
export const ClipboardAddon: typeof Clipboard.ClipboardAddon = clipboardModule.ClipboardAddon
export type ClipboardAddon = Clipboard.ClipboardAddon
export const FitAddon: typeof Fit.FitAddon = fitModule.FitAddon
export type FitAddon = Fit.FitAddon
export const Unicode11Addon: typeof Unicode11.Unicode11Addon = unicode11Module.Unicode11Addon
export type Unicode11Addon = Unicode11.Unicode11Addon
export const WebLinksAddon: typeof WebLinks.WebLinksAddon = webLinksModule.WebLinksAddon
export type WebLinksAddon = WebLinks.WebLinksAddon
export const WebglAddon: typeof Webgl.WebglAddon = webglModule.WebglAddon
export type WebglAddon = Webgl.WebglAddon
