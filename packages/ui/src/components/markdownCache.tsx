import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import { memo, type ReactNode } from 'react'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import type { BlockProps, Components } from 'streamdown'
import { type Pluggable, type PluggableList, unified } from 'unified'
import { loadedKatex, selectsMath, useKatex, withMathSyntax } from './markdownMath'

// Finished markdown parses to the same elements every time, yet the renderer
// parses it again whenever it mounts, so reopening a conversation, switching
// back to one or finding in one parsed every reply drawn. Its elements are kept
// here instead, by the text and the plugins and components that drew them.

/** Splits nothing, so a finished document is one block, parsed whole as the
 *  renderer's static mode parses it. */
export const wholeDocument = (markdown: string): string[] => [markdown]

/** The most recently used entries, as many as weigh up to `limit` together. */
class Recent<V> {
  private readonly entries = new Map<string, V>()
  private readonly limit: number
  private readonly weigh: (key: string) => number
  private weight = 0

  constructor(limit: number, weigh: (key: string) => number) {
    this.limit = limit
    this.weigh = weigh
  }

  get(key: string): V | undefined {
    const value = this.entries.get(key)
    if (value !== undefined) {
      this.entries.delete(key)
      this.entries.set(key, value)
    }
    return value
  }

  set(key: string, value: V): void {
    const weight = this.weigh(key)
    if (weight > this.limit) {
      return
    }
    if (!this.entries.delete(key)) {
      this.weight += weight
    }
    this.entries.set(key, value)
    for (const oldest of this.entries.keys()) {
      if (this.weight <= this.limit) {
        break
      }
      this.entries.delete(oldest)
      this.weight -= this.weigh(oldest)
    }
  }
}

const ids = new WeakMap<object, number>()
let nextId = 0

/** A plugin, plugin entry or component by identity, or a tag name as itself. */
function idOf(value: unknown): string {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) {
    return JSON.stringify(value) ?? ''
  }
  let id = ids.get(value)
  if (id === undefined) {
    id = nextId++
    ids.set(value, id)
  }
  return String(id)
}

// The renderer passes the same lists and components to every block of a
// document and every render of it, so each is read once.
const keys = new WeakMap<object, string>()

function keyOf<T extends object>(value: T, read: (value: T) => string): string {
  let key = keys.get(value)
  if (key === undefined) {
    key = read(value)
    keys.set(value, key)
  }
  return key
}

const listKey = (plugins: PluggableList) => keyOf(plugins, (list) => list.map(idOf).join(','))

const componentsKey = (components: Components) =>
  keyOf(components, (all) =>
    Object.entries(all)
      .map(([tag, component]) => `${tag}=${idOf(component)}`)
      .join(','),
  )

type Processor = ReturnType<typeof createProcessor>

// The renderer's own pipeline. It escapes raw HTML only when rehype-raw is
// missing from the plugins, and filters elements and URLs only when given
// filters; Markdown always passes rehype-raw and never a filter.
function createProcessor(remark: PluggableList, rehype: PluggableList) {
  return unified()
    .use(remarkParse)
    .use(remark)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehype)
}

const processors = new Recent<Processor>(8, () => 1)

/** The renderer's pipeline for these plugins, built once. */
export function processorFor(remark: PluggableList, rehype: PluggableList): Processor {
  const plugins = `${listKey(remark)}|${listKey(rehype)}`
  let processor = processors.get(plugins)
  if (!processor) {
    processor = createProcessor(remark, rehype)
    processors.set(plugins, processor)
  }
  return processor
}

const createTypesetter = (plugin: Pluggable) => unified().use([plugin])

let typesetter: { plugin: Pluggable; processor: ReturnType<typeof createTypesetter> } | undefined

// KaTeX's plugin on its own, to run after the rest of the pipeline as the
// last plugin of it would.
function typesetterFor(plugin: Pluggable) {
  if (typesetter?.plugin !== plugin) {
    typesetter = { plugin, processor: createTypesetter(plugin) }
  }
  return typesetter.processor
}

// The text the cache holds, whose elements take about 50 bytes a character:
// about 10 MB for the replies of several sessions, or one long document.
const TEXT_LIMIT = 200_000

/** Elements drawn, and whether they hold math left as text while KaTeX loads. */
interface Drawn {
  options: string
  elements: ReactNode
  plain: boolean
}

const drawn = new Recent<Drawn>(TEXT_LIMIT, (text) => text.length)

// Text is parsed with the math plugin's syntax, as it is drawn once KaTeX has
// loaded, so text without math draws, and is kept, the same either way. Text
// with math is drawn plain until then, and drawn again once it has.
function draw(
  text: string,
  remark: PluggableList,
  rehype: PluggableList,
  components: Components,
): Drawn {
  const options = `${listKey(remark)}|${listKey(rehype)}|${componentsKey(components)}`
  const katex = loadedKatex()
  const cached = drawn.get(text)
  if (cached?.options === options && !(cached.plain && katex)) {
    return cached
  }
  const processor = processorFor(withMathSyntax(remark), rehype)
  let tree = processor.runSync(processor.parse(text), text)
  let plain = false
  if (selectsMath(tree)) {
    if (katex) {
      typesetterFor(katex).runSync(tree, text)
    } else {
      const without = processorFor(remark, rehype)
      tree = without.runSync(without.parse(text), text)
      plain = true
    }
  }
  const elements = toJsxRuntime(tree as Parameters<typeof toJsxRuntime>[0], {
    Fragment,
    components,
    ignoreInvalidStyle: true,
    jsx,
    jsxs,
    passKeys: true,
    passNode: true,
  })
  const entry = { options, elements, plain }
  drawn.set(text, entry)
  return entry
}

const NO_PLUGINS: PluggableList = []
const NO_COMPONENTS: Components = {}

/** A finished block, drawn from the elements its text last parsed to. */
export const CachedBlock = memo(function CachedBlock({
  content,
  components,
  remarkPlugins,
  rehypePlugins,
}: BlockProps) {
  const { elements, plain } = draw(
    content,
    remarkPlugins ?? NO_PLUGINS,
    rehypePlugins ?? NO_PLUGINS,
    components ?? NO_COMPONENTS,
  )
  useKatex(plain)
  return elements
})
