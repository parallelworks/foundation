type KeyEvent = Pick<
  KeyboardEvent,
  'type' | 'keyCode' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'
>

export function isCtrlC(e: KeyEvent): boolean {
  return (
    e.type === 'keydown' &&
    // keyCode, not key: xterm sends ^C by keyCode, which is 67 with caps lock
    // on and on non-Latin layouts, where key is 'C' or 'с'.
    e.keyCode === 67 &&
    e.ctrlKey &&
    !e.shiftKey &&
    !e.altKey &&
    !e.metaKey
  )
}

type SelectableTerminal = {
  getSelection(): string
  clearSelection(): void
}

// As in other Windows terminals: with text selected, ctrl+c copies instead of
// interrupting. Clearing the selection lets the next ctrl+c reach the shell.
// The text, not hasSelection(), decides: a selection of blank cells has no
// text and would empty the clipboard.
export function copySelectionOnCtrlC(
  terminal: SelectableTerminal,
  e: KeyEvent & Pick<KeyboardEvent, 'preventDefault'>,
  copy: (text: string) => void,
): boolean {
  if (!isCtrlC(e)) {
    return false
  }
  const selection = terminal.getSelection()
  if (!selection) {
    return false
  }
  e.preventDefault()
  terminal.clearSelection()
  copy(selection)
  return true
}
