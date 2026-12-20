import {
  type AnchorHTMLAttributes,
  type ComponentType,
  createContext,
  type HTMLAttributes,
  memo,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import {
  Block,
  type BlockProps,
  type ControlsConfig,
  defaultComponents,
  defaultRehypePlugins,
  defaultRemarkPlugins,
  type ExtraProps,
  type PluginConfig,
  Streamdown,
  useIsCodeFenceIncomplete,
} from 'streamdown'
import type { PluggableList } from 'unified'
import { cx } from '../cx'
import { CodeBlock } from './CodeBlock'
import { CODE_THEMES } from './codeTheme'
import { ExternalLink } from './ExternalLink'
import { rehypeHttpsImagesOnly } from './httpsImages'
import type { MarkdownProps } from './Markdown'
import { CachedBlock, processorFor, wholeDocument } from './markdownCache'
import { rehypeCodeBreaks } from './markdownCodeBreaks'
import { openFence } from './markdownFence'
import {
  hasMath,
  loadedKatex,
  mightHaveMath,
  useKatex,
  withKatex,
  withMathSyntax,
} from './markdownMath'
import { readIsDark } from './useCssIsDark'

// Math is no plugin here: each block takes it on its own, once KaTeX has
// loaded (see markdownMath). Nor is code: every fenced block draws as a
// CodeBlock, which highlights with its own highlighter (see codeHighlight), so
// the renderer's code plugin was never asked to highlight anything, yet it
// brought shiki and its regex engine into the renderer's chunk.
const basePlugins: PluginConfig = {}

// @streamdown/mermaid statically imports mermaid (megabytes), so it loads on
// demand, only once some markdown holds a mermaid fence, and the plugin set
// upgrades in place once ready.
let pluginsWithMermaid: PluginConfig | undefined
let mermaidLoad: Promise<void> | undefined

function loadMermaid(): Promise<void> {
  mermaidLoad ??= import('@streamdown/mermaid').then(({ createMermaidPlugin }) => {
    const base = createMermaidPlugin()
    pluginsWithMermaid = {
      ...basePlugins,
      mermaid: {
        ...base,
        // Mermaid inlines resolved colors into its SVG, so it can't follow the
        // --theme-* tokens; it takes the host's scheme at its first diagram.
        // The layout and look are mermaid 11's defaults, kept explicitly: mermaid
        // 12 defaults to ELK, which downloads about 1.5 MB more per flowchart and
        // redraws every diagram, so a host on either major draws them alike.
        getMermaid: (config?: Parameters<typeof base.getMermaid>[0]) =>
          base.getMermaid({
            theme: readIsDark() ? 'dark' : 'neutral',
            layout: 'dagre',
            look: 'classic',
            ...config,
          }),
      },
    }
  })
  return mermaidLoad
}

// Passing rehypePlugins replaces Streamdown's list rather than extending it,
// so its own plugins go first.
export const rehypePlugins = [...Object.values(defaultRehypePlugins), rehypeCodeBreaks]

// A lone `~` is how prose says "about" ("~$3/day"); GFM's default reads a pair
// of them as strikethrough and crosses out whatever lies between. `~~x~~` still
// strikes.
export const remarkPlugins = Object.entries(defaultRemarkPlugins).map(([name, plugin]) =>
  name === 'gfm' ? [Array.isArray(plugin) ? plugin[0] : plugin, { singleTilde: false }] : plugin,
) as NonNullable<Parameters<typeof Streamdown>[0]['remarkPlugins']>

export const httpsImagesRehypePlugins = [
  ...Object.entries(defaultRehypePlugins).flatMap(([name, plugin]) =>
    name === 'harden' ? [rehypeHttpsImagesOnly, plugin] : [plugin],
  ),
  rehypeCodeBreaks,
]

interface CodeControls {
  copy: boolean
  /** The file's name without its extension, or null for no download button. */
  download: string | null
}

const CodeContext = createContext<CodeControls & { diagrams: boolean }>({
  copy: true,
  download: 'file',
  diagrams: false,
})

/** The code of a fence still streaming in, read from the text rather than parsed with it. */
const OpenFenceCode = createContext<string | null>(null)

// The renderer's own reading of `controls`: on unless turned off, as a whole,
// for code, or per button.
function codeControls(controls: ControlsConfig | undefined): CodeControls {
  if (controls === false) {
    return { copy: false, download: null }
  }
  const code = controls === undefined || controls === true ? true : controls.code
  if (code === false) {
    return { copy: false, download: null }
  }
  if (code === undefined || code === true) {
    return { copy: true, download: 'file' }
  }
  const { download } = code
  return {
    copy: code.copy !== false,
    download: download === false ? null : typeof download === 'object' ? download.filename : 'file',
  }
}

const EXTENSIONS: Record<string, string> = {
  javascript: 'js',
  typescript: 'ts',
  python: 'py',
  ruby: 'rb',
  rust: 'rs',
  golang: 'go',
  bash: 'sh',
  shell: 'sh',
  shellscript: 'sh',
  zsh: 'sh',
  console: 'sh',
  markdown: 'md',
  text: 'txt',
  plaintext: 'txt',
  csharp: 'cs',
  kotlin: 'kt',
  powershell: 'ps1',
  dockerfile: 'Dockerfile',
}

// The download's extension for a fence's language: its usual one where it has
// a name of its own, the language itself where that is one, such as yaml or go.
function extensionFor(language: string): string {
  const lang = language.toLowerCase()
  return EXTENSIONS[lang] ?? (/^[a-z0-9+]{1,10}$/.test(lang) ? lang : 'txt')
}

const LANGUAGE = /language-([^\s]+)/
const START_LINE = /startLine=(\d+)/
const NO_LINE_NUMBERS = /\bnoLineNumbers\b/

type CodeProps = HTMLAttributes<HTMLElement> & ExtraProps & { 'data-block'?: string }

const DefaultCode = defaultComponents.code as ComponentType<CodeProps>

function textOf(children: unknown): string {
  if (typeof children === 'string') {
    return children
  }
  if (Array.isArray(children)) {
    return children.map(textOf).join('')
  }
  if (children && typeof children === 'object' && 'props' in children) {
    return textOf((children as { props: { children?: unknown } }).props.children)
  }
  return ''
}

// A fenced block renders as the CodeBlock a page uses, so the two can't drift;
// inline code and diagrams stay the renderer's own. Until the diagram plugin
// has loaded, a diagram's fence shows as its code.
function MarkdownCode(props: CodeProps) {
  const { copy, download, diagrams } = useContext(CodeContext)
  const open = useContext(OpenFenceCode)
  const incomplete = useIsCodeFenceIncomplete()
  const language = props.className?.match(LANGUAGE)?.[1] ?? ''
  if (!('data-block' in props) || (diagrams && language === 'mermaid')) {
    return <DefaultCode {...props} />
  }
  const meta = props.node?.properties?.['metastring']
  const metastring = typeof meta === 'string' ? meta : ''
  const start = Number.parseInt(metastring.match(START_LINE)?.[1] ?? '1', 10)
  return (
    <CodeBlock
      className="my-3.5"
      code={open ?? textOf(props.children)}
      language={language}
      copy={copy}
      filename={download === null ? undefined : `${download}.${extensionFor(language)}`}
      lineNumbers={NO_LINE_NUMBERS.test(metastring) ? false : undefined}
      startLine={Math.max(1, start)}
      maxHeight={400}
      streaming={incomplete}
    />
  )
}

function MarkdownLink({
  node: _node,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & ExtraProps) {
  return <ExternalLink {...props} className={cx('link wrap-break-word', props.className)} />
}

const TABLE_ROW = /^\s*\|/
const TABLE_DELIMITER = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/

/** While a reply streams, a table's opening rows read as stray pipes until its
 *  delimiter row arrives; they are held back until then. */
export function withoutUnfinishedTable(text: string): string {
  if ((text.match(/^\s*(```|~~~)/gm)?.length ?? 0) % 2 === 1) {
    return text
  }
  const lines = text.split('\n')
  let start = lines.length
  while (start > 0 && TABLE_ROW.test(lines[start - 1] ?? '')) {
    start--
  }
  if (start === lines.length) {
    return text
  }
  const rows = lines.slice(start)
  if (rows.length >= 2 && TABLE_DELIMITER.test(rows[1] ?? '')) {
    return text
  }
  return lines.slice(0, start).join('\n')
}

const NO_PLUGINS: PluggableList = []

// A host's own `code` or `pre` reads a fence's code from what is parsed, so it gets the fence
// parsed whole.
function drawsFences(components: BlockProps['components']): boolean {
  return components?.code === MarkdownCode && components.pre === defaultComponents.pre
}

/** A block of streamed markdown: the renderer's own, its math as text until KaTeX has loaded. A
 *  block KaTeX has nothing in keeps its plugins, so it never draws again for KaTeX. A fence still
 *  open is parsed as its first line alone, which draws the same elements, and its code is handed
 *  to them as it grows, so a chunk of code parses nothing. */
const MathBlock = memo(function MathBlock(props: BlockProps) {
  const { content, isIncomplete, remarkPlugins = NO_PLUGINS, rehypePlugins = NO_PLUGINS } = props
  const fence = isIncomplete && drawsFences(props.components) ? openFence(content) : null
  const parsed = fence ? fence.head : content
  const katex = loadedKatex()
  const plain =
    !katex && hasMath(parsed, processorFor(withMathSyntax(remarkPlugins), rehypePlugins))
  useKatex(plain)
  return (
    <OpenFenceCode value={fence ? fence.code : null}>
      <Block
        {...props}
        content={parsed}
        remarkPlugins={plain ? remarkPlugins : withMathSyntax(remarkPlugins)}
        rehypePlugins={
          katex && mightHaveMath(parsed) ? withKatex(rehypePlugins, katex) : rehypePlugins
        }
      />
    </OpenFenceCode>
  )
})

export default function MarkdownImpl({
  children,
  isStreaming,
  controls,
  components,
  httpsImagesOnly,
  compact,
}: MarkdownProps) {
  // Markdown that has streamed keeps the renderer's own blocks once it
  // finishes, with nothing left to animate or repair: blocks of another kind
  // would draw again, their code uncolored and scrolled back to the top.
  // Markdown that hasn't is one block, drawn from the parse cache.
  const [streamed, setStreamed] = useState(!!isStreaming)
  if (isStreaming && !streamed) {
    setStreamed(true)
  }
  const needsMermaid = !!children && children.includes('```mermaid')
  const [, setMermaidReady] = useState(() => !!pluginsWithMermaid)
  useEffect(() => {
    if (!needsMermaid || pluginsWithMermaid) {
      return
    }
    let live = true
    loadMermaid().then(() => {
      if (live) {
        setMermaidReady(true)
      }
    })
    return () => {
      live = false
    }
  }, [needsMermaid])
  const plugins = needsMermaid && pluginsWithMermaid ? pluginsWithMermaid : basePlugins
  const { copy, download } = codeControls(controls)
  const diagrams = plugins === pluginsWithMermaid
  // Configuration changes must update mounted blocks without replacing their type.
  const codeConfig = useMemo(() => ({ copy, download, diagrams }), [copy, download, diagrams])
  const renderers = useMemo(
    () => ({ code: MarkdownCode, a: MarkdownLink, ...components }),
    [components],
  )
  return (
    <CodeContext value={codeConfig}>
      <div
        className={cx(
          'markdown whitespace-normal text-start w-full',
          compact && 'markdown-compact',
        )}
      >
        <Streamdown
          mode="streaming"
          {...(streamed
            ? { BlockComponent: MathBlock }
            : { BlockComponent: CachedBlock, parseMarkdownIntoBlocksFn: wholeDocument })}
          isAnimating={isStreaming ?? false}
          parseIncompleteMarkdown={isStreaming ?? false}
          {...(isStreaming ? ({ caret: 'block', className: 'markdown-streaming' } as const) : {})}
          {...(controls === undefined ? {} : { controls })}
          plugins={plugins}
          remarkPlugins={remarkPlugins}
          rehypePlugins={httpsImagesOnly ? httpsImagesRehypePlugins : rehypePlugins}
          shikiTheme={CODE_THEMES}
          components={renderers}
        >
          {(isStreaming ? withoutUnfinishedTable(children || '') : children) || ''}
        </Streamdown>
      </div>
    </CodeContext>
  )
}
