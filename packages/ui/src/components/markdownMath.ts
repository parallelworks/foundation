import { useEffect, useSyncExternalStore } from 'react'
import remarkMath from 'remark-math'
import type { Pluggable, PluggableList } from 'unified'

// KaTeX and its stylesheet are about a quarter of the markdown renderer, and
// most markdown has no math, so they load only once some markdown has math to
// typeset. Until then that markdown draws as it would without the math plugin:
// its math as the text it was written as. Markdown without math parses with the
// plugin's syntax either way, and draws the same before and after: there is
// nothing for KaTeX to change.

/** The math plugin's syntax as it reads it: `$$` for inline math, never a single `$`. */
export const remarkMathPlugin: Pluggable = [remarkMath, { singleDollarTextMath: false }]

// The classes KaTeX's rehype plugin typesets an element for.
const MATH_CLASSES = ['language-math', 'math-display', 'math-inline']

interface Node {
  type: string
  lang?: string | null | undefined
  properties?: { className?: unknown } | undefined
  children?: Node[] | undefined
}

/** The renderer's pipeline: a syntax tree from text, and the elements from that tree. */
interface Pipeline {
  parse(text: string): Node
  runSync(tree: Node, file: string): Node
}

/** Whether KaTeX's rehype plugin would typeset any element of a tree, read as it reads one. */
export function selectsMath(node: Node): boolean {
  const classes = node.properties?.className
  if (
    node.type === 'element' &&
    Array.isArray(classes) &&
    MATH_CLASSES.some((name) => classes.includes(name))
  ) {
    return true
  }
  return node.children?.some(selectsMath) ?? false
}

// An element takes one of those classes only from math syntax, which opens
// with `$$`; from a fence whose language decodes to "math"; or from raw HTML
// that names a class with "math" in it. No named character reference decodes
// to an ASCII letter of "math", so a fence's language or a class can spell it
// only as written or with numeric references.
const MATH_FENCE = /(?:`{3}|~{3})[ \t]*(?:m|&#)/
const MATH_OR_REFERENCE = /math|&#/

/** False for text in which the math plugin can't find math; cheap enough to run on every render. */
export function mightHaveMath(text: string): boolean {
  return (
    text.includes('$$') ||
    MATH_FENCE.test(text) ||
    (text.includes('<') && MATH_OR_REFERENCE.test(text))
  )
}

// In the syntax tree, only math, a fence in "math" and raw HTML can become an
// element with a math class.
function mayHoldMath(node: Node): boolean {
  if (
    node.type === 'math' ||
    node.type === 'inlineMath' ||
    node.type === 'html' ||
    (node.type === 'code' && node.lang === 'math')
  ) {
    return true
  }
  return node.children?.some(mayHoldMath) ?? false
}

/** Whether KaTeX would typeset any of `text` drawn by `processor`, the renderer's own pipeline
 *  with the math plugin's syntax and without KaTeX. Exact: what the syntax tree leaves open, such
 *  as math in raw HTML or a footnote nothing cites, is settled by running the pipeline. */
export function hasMath(text: string, processor: Pipeline): boolean {
  if (!mightHaveMath(text)) {
    return false
  }
  const tree = processor.parse(text)
  if (!mayHoldMath(tree)) {
    return false
  }
  return selectsMath(processor.runSync(tree, text))
}

const withSyntax = new WeakMap<PluggableList, PluggableList>()

/** The remark plugins with the math plugin's syntax after them, the same list each time. */
export function withMathSyntax(plugins: PluggableList): PluggableList {
  let list = withSyntax.get(plugins)
  if (!list) {
    list = [...plugins, remarkMathPlugin]
    withSyntax.set(plugins, list)
  }
  return list
}

let katex: Pluggable | undefined
let loading: Promise<Pluggable> | undefined
const listeners = new Set<() => void>()

/** KaTeX's rehype plugin once it has loaded. */
export const loadedKatex = (): Pluggable | undefined => katex

/** Loads KaTeX and its stylesheet. A failed load is forgotten, so the next math tries again. */
export function loadKatex(): Promise<Pluggable> {
  loading ??= import('./markdownKatex').then(
    ({ math }) => {
      katex = math.rehypePlugin
      for (const listener of listeners) {
        listener()
      }
      return katex
    },
    (error: unknown) => {
      loading = undefined
      throw error
    },
  )
  return loading
}

const withTypesetting = new WeakMap<PluggableList, PluggableList>()

/** The rehype plugins with KaTeX's after them, the same list each time. */
export function withKatex(plugins: PluggableList, plugin: Pluggable): PluggableList {
  let list = withTypesetting.get(plugins)
  if (!list) {
    list = [...plugins, plugin]
    withTypesetting.set(plugins, list)
  }
  return list
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const ignore = () => () => {}

/** For markdown drawn with its math as text: loads KaTeX, and draws again once it has. A failed
 *  load leaves the text as it is. */
export function useKatex(drawnPlain: boolean): void {
  useSyncExternalStore(drawnPlain ? subscribe : ignore, loadedKatex, loadedKatex)
  useEffect(() => {
    if (drawnPlain) {
      loadKatex().catch(() => {})
    }
  }, [drawnPlain])
}
