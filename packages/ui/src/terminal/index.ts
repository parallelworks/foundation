export { setClipboard, writeOnlyClipboard } from './clipboard'
export type { TerminalConnection } from './connection'
export { copySelectionOnCtrlC, isCtrlC } from './ctrlC'
export {
  AttachAddon,
  createMessageArray,
  createPasteImageMessage,
  createResizeMessage,
  createTerminalMessage,
  decodeTerminalIdPrefix,
  encodeTerminalIdPrefix,
  framedSocketConnection,
  type ICreateTerminalMessage,
  type IGetTerminalResponse,
  MAX_PASTE_IMAGE_BYTES,
  MESSAGE_TYPES,
  PROTOCOL_VERSION,
  sendDataToWS,
  sendTextToWS,
} from './framing'
export { KittyKeyboardTracker, kittyEnterSequence, trackKittyKeyboard } from './kittyKeyboard'
export {
  clampTerminalFontSize,
  DEFAULT_TERMINAL_FONT_SIZE,
  MAX_TERMINAL_FONT_SIZE,
  MIN_TERMINAL_FONT_SIZE,
  openWebLink,
  ShellTerminal,
  type ShellTerminalOptions,
  TERMINAL_FONT_FAMILY,
  type TerminalAppearance,
  terminalOptions,
} from './ShellTerminal'
export { Terminal, type TerminalHandle, type TerminalProps } from './Terminal'
export { readTerminalTheme } from './theme'
