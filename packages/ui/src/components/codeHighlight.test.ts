import { createHighlighter, type ThemeRegistration } from 'shiki'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { toLines } from './codeHighlight'
import { CODE_THEMES } from './codeTheme'

const theme = (name: string, type: 'light' | 'dark', comment: string): ThemeRegistration => ({
  name,
  type,
  fg: 'var(--text)',
  bg: 'var(--bg)',
  tokenColors: [
    { scope: ['comment', 'punctuation.definition.comment'], settings: { fontStyle: comment } },
    { scope: ['storage.type'], settings: { fontStyle: 'bold underline' } },
    { scope: ['string'], settings: { fontStyle: 'strikethrough' } },
  ],
})

// The tokens of `code` as the highlighter gives them for a light and a dark theme together.
async function twoThemes(code: string, light: ThemeRegistration, dark: ThemeRegistration) {
  const highlighter = await createHighlighter({
    themes: [light, dark],
    langs: ['ts'],
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  })
  const { tokens } = highlighter.codeToTokens(code, {
    lang: 'ts',
    themes: { light: light.name ?? '', dark: dark.name ?? '' },
  })
  return toLines(tokens)[0] ?? []
}

const find = (line: Awaited<ReturnType<typeof twoThemes>>, text: string) =>
  line.find((token) => token.content.includes(text))

describe('toLines', () => {
  it('reads the italics, bold, underline and strikethrough a theme sets', async () => {
    const line = await twoThemes(
      `const s = 'x' // note`,
      theme('a-light', 'light', 'italic'),
      theme('a-dark', 'dark', 'italic'),
    )
    expect(find(line, 'note')).toMatchObject({ fontStyle: 'italic' })
    expect(find(line, 'const')).toMatchObject({ fontWeight: 'bold', textDecoration: 'underline' })
    expect(find(line, 'x')).toMatchObject({ textDecoration: 'line-through' })
    // Code the theme sets no style for carries none.
    const plain = find(line, ' s ')
    expect(plain).toEqual({ content: plain?.content, color: 'var(--text)' })
  })

  it('takes the light theme’s style, as it takes its color, and nothing where it sets none', async () => {
    const lightOnly = await twoThemes(
      '// note',
      theme('b-light', 'light', 'italic'),
      theme('b-dark', 'dark', ''),
    )
    expect(find(lightOnly, 'note')?.fontStyle).toBe('italic')
    const darkOnly = await twoThemes(
      '// note',
      theme('c-light', 'light', ''),
      theme('c-dark', 'dark', 'italic underline'),
    )
    expect(find(darkOnly, 'note')).not.toHaveProperty('fontStyle')
    expect(find(darkOnly, 'note')).not.toHaveProperty('textDecoration')
  })
})

describe('the code themes', () => {
  // So the light theme's colors and styles are the code's in either mode.
  it('set the same colors and styles in light and dark', () => {
    expect(CODE_THEMES[1].tokenColors).toEqual(CODE_THEMES[0].tokenColors)
  })
})
