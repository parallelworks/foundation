// Syntax tokens for diff rows via shiki — the same engine, theme, and
// per-language lazy-highlighter pattern @streamdown/code uses for markdown
// code blocks, so the two stay visually consistent and the consumer bundle
// dedupes to one shiki. Everything loads lazily on the first diff render.
// Colors are the theme's code tokens, so diffs follow the host's theme.
import { CODE_THEME } from '../../components/codeTheme'

export interface DiffToken {
  content: string
  color?: string
}

type Highlighter = {
  codeToTokensBase: (
    code: string,
    opts: { lang: string; theme: string },
  ) => Array<Array<{ content: string; color?: string }>>
}

const highlighters = new Map<string, Promise<Highlighter | null>>()

function getHighlighter(lang: string): Promise<Highlighter | null> {
  let p = highlighters.get(lang)
  if (!p) {
    p = (async () => {
      const [{ createHighlighter }, { createJavaScriptRegexEngine }] = await Promise.all([
        import('shiki'),
        import('shiki/engine/javascript'),
      ])
      return (await createHighlighter({
        langs: [lang],
        themes: [CODE_THEME],
        engine: createJavaScriptRegexEngine({ forgiving: true }),
      })) as unknown as Highlighter
    })().catch(() => null)
    highlighters.set(lang, p)
  }
  return p
}

// Tokenizes the diff's lines as one block so multi-line grammar (comments,
// template literals) survives, returning per-line tokens aligned to the
// input. Null means "render plain" — unknown language or a load failure.
export async function tokenizeDiffLines(
  lines: string[],
  lang: string,
): Promise<DiffToken[][] | null> {
  const highlighter = await getHighlighter(lang)
  if (!highlighter) {
    return null
  }
  try {
    const tokens = highlighter.codeToTokensBase(lines.join('\n'), {
      lang,
      theme: CODE_THEME.name as string,
    })
    if (tokens.length !== lines.length) {
      return null
    }
    return tokens.map((line) =>
      line.map((t) => ({
        content: t.content,
        ...(t.color ? { color: t.color } : {}),
      })),
    )
  } catch {
    return null
  }
}
