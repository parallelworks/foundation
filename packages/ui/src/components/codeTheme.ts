// The syntax theme for highlighted code, written in the theme's code tokens so
// a code block follows whatever theme the host applies, live, in both modes and
// on wide-gamut screens, without re-highlighting.
import type { ThemeRegistration } from 'shiki'
import { CODE_SCOPES } from '../theme/codeScopes'
import type { ThemeToken } from '../theme/derive'

const v = (token: ThemeToken) => `var(${token})`

function registration(name: string, type: 'light' | 'dark'): ThemeRegistration {
  return {
    name,
    type,
    fg: v('--theme-code-text'),
    bg: v('--theme-code-bg'),
    colors: {
      'editor.background': v('--theme-code-bg'),
      'editor.foreground': v('--theme-code-text'),
    },
    tokenColors: CODE_SCOPES.map(({ scopes, token, fontStyle }) => ({
      scope: [...scopes],
      settings: { foreground: v(token), ...(fontStyle ? { fontStyle } : {}) },
    })),
  }
}

/** The light and dark registrations; they're the same tokens, so either mode follows the theme. */
export const CODE_THEMES: [ThemeRegistration, ThemeRegistration] = [
  registration('theme-code-light', 'light'),
  registration('theme-code-dark', 'dark'),
]

/** The name to highlight with when one theme is enough. */
export const CODE_THEME = CODE_THEMES[0]
