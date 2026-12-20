// While a reply streams, a code fence it hasn't closed grows by a line or so a chunk, and parsing
// the whole fence again for each one costs more the longer it gets. Its code is read here instead,
// as the parser reads it, and the fence is parsed only once its line is complete and again once it
// closes. Anything the parser might read otherwise is left to the parser.

const OPENER = /^( {0,3})(`{3,}|~{3,})([^\n]*)\n/

/** A block that is a fence still open: its first line, and its code as the renderer draws it. */
export interface OpenFence {
  head: string
  code: string
}

// Languages a plugin draws as something other than code.
const DRAWN = /^(?:math|mermaid)$/i

/** The fence `block` opens and never closes, or null for anything else, including a fence whose
 *  text the parser might read other than as written: escapes, character references, carriage
 *  returns, NULs, or tabs where its indentation is taken off. */
export function openFence(block: string): OpenFence | null {
  const opener = OPENER.exec(block)
  if (!opener) {
    return null
  }
  const [line, indent = '', fence = '', info = ''] = opener
  const mark = fence[0] === '`' ? '`' : '~'
  const language = info.trim().split(/[ \t]/, 1)[0] ?? ''
  if ((mark === '`' && info.includes('`')) || /[\\&\r\0]/.test(info) || DRAWN.test(language)) {
    return null
  }
  const body = block.slice(line.length)
  if (/[\r\0]/.test(body) || (indent !== '' && body.includes('\t'))) {
    return null
  }
  // Any line that might close it, read as loosely as the renderer reads one.
  if (new RegExp(`^[ \\t]{0,3}${mark}{${fence.length},}`, 'm').test(body)) {
    return null
  }
  // Only a line feed starts a line here: with the `m` flag, `^` would also match after U+2028 and
  // U+2029, which the parser reads as text.
  const lines =
    indent === '' ? body : body.replace(new RegExp(`(^|\\n) {1,${indent.length}}`, 'g'), '$1')
  // The parser drops an empty first line, and the renderer ends the code with a line break.
  const code = lines.startsWith('\n') ? lines.slice(1) : lines
  return { head: line.slice(0, -1), code: code === '' || code.endsWith('\n') ? code : `${code}\n` }
}
