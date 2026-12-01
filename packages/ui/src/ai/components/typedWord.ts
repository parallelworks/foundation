/** `text` with what was typed from `start` to `caret` replaced by `word` and a space, unless
 *  one already follows, and the caret after them. */
export function replaceTyped(
  text: string,
  start: number,
  caret: number,
  word: string,
): { text: string; caret: number } {
  const after = text.slice(caret)
  const before = text.slice(0, start) + word + (/^\s/.test(after) ? '' : ' ')
  return { text: before + after, caret: before.length }
}
