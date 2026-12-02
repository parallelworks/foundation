// Highlighting for CodeBlock, through the same plugin Markdown's renderer
// uses, so a block on a page and a fenced block in an answer share one shiki,
// one cache of results and one set of colors. CodeBlock imports this module
// only once it renders, so the highlighter never rides along in a page chunk.
import { code as plugin } from '@streamdown/code'
import type { BundledLanguage } from 'shiki'
import { CODE_THEMES } from './codeTheme'

/** A token's text and the CSS properties it is drawn with. */
export interface CodeToken {
  content: string
  color?: string
  fontStyle?: 'italic'
  fontWeight?: 'bold'
  textDecoration?: string
}

interface ShikiToken {
  content: string
  color?: string
  htmlStyle?: Record<string, string>
}

// With two themes, shiki writes a token's font styles only as each theme's
// variables, for the page's CSS to apply, and `inherit` where a theme sets none.
const lightStyle = (token: ShikiToken, property: string) => {
  const value = token.htmlStyle?.[`--shiki-light-${property}`]
  return value && value !== 'inherit' ? value : undefined
}

export function toLines(tokens: ShikiToken[][]): CodeToken[][] {
  return tokens.map((line) =>
    line.map((token) => {
      // Both registrations hold the same --theme-code-* variables and styles, so
      // the light color and style are the code's in either mode.
      const color = token.htmlStyle?.['color'] ?? token.color
      const fontStyle = lightStyle(token, 'font-style')
      const fontWeight = lightStyle(token, 'font-weight')
      const textDecoration = lightStyle(token, 'text-decoration')
      return {
        content: token.content,
        ...(color ? { color } : {}),
        ...(fontStyle === 'italic' ? { fontStyle } : {}),
        ...(fontWeight === 'bold' ? { fontWeight } : {}),
        ...(textDecoration ? { textDecoration } : {}),
      }
    }),
  )
}

/** Tokens for each line of `source`, at once when they are cached, otherwise
 *  null now and `onReady` once the language has loaded. A language the
 *  highlighter doesn't know reads as plain text. */
export function highlightCode(
  source: string,
  language: string,
  incomplete: boolean,
  onReady: (lines: CodeToken[][]) => void,
): CodeToken[][] | null {
  const result = plugin.highlight(
    {
      code: source,
      language: (language || 'text') as BundledLanguage,
      themes: CODE_THEMES,
      isIncomplete: incomplete,
    },
    (later) => onReady(toLines(later.tokens as ShikiToken[][])),
  )
  return result ? toLines(result.tokens as ShikiToken[][]) : null
}
