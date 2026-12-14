import type { IClipboardProvider } from '@xterm/addon-clipboard'

/** Puts text on the system clipboard: a ClipboardItem where the browser has
 *  one, writeText where it does not, and a hidden textarea and execCommand
 *  where neither is allowed. Rejects when every route was refused. */
export async function setClipboard(text: string): Promise<void> {
  try {
    const type = 'text/plain'
    const blob = new Blob([text], { type })
    await navigator.clipboard.write([new ClipboardItem({ [type]: blob })])
    return
  } catch {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      const textarea = document.createElement('textarea')
      textarea.value = text
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      const copied = document.execCommand('copy')
      textarea.remove()
      if (!copied) {
        throw new Error('Clipboard access was denied')
      }
    }
  }
}

/**
 * The clipboard a program in the shell reaches through OSC 52: it may put text
 * on the system clipboard, never read it, so a remote host cannot see what the
 * person copied elsewhere. Only the system selection is written; the primary
 * selection has no browser equivalent.
 */
export function writeOnlyClipboard(copy: (text: string) => Promise<void>): IClipboardProvider {
  return {
    readText: () => '',
    writeText: async (selection, text) => {
      if (selection !== 'c') {
        return
      }
      await copy(text)
    },
  }
}
