import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import { memo, type ReactNode } from 'react'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import type { BlockProps, Components } from 'streamdown'
import { type PluggableList, unified } from 'unified'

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

// The text the cache holds, whose elements take about 50 bytes a character:
// about 10 MB for the replies of several sessions, or one long document.
const TEXT_LIMIT = 200_000

const drawn = new Recent<{ options: string; elements: ReactNode }>(
  TEXT_LIMIT,
  (text) => text.length,
)

function draw(
  text: string,
  remark: PluggableList,
  rehype: PluggableList,
  components: Components,
): ReactNode {
  const plugins = `${listKey(remark)}|${listKey(rehype)}`
  const options = `${plugins}|${componentsKey(components)}`
  const cached = drawn.get(text)
  if (cached?.options === options) {
    return cached.elements
  }
  let processor = processors.get(plugins)
  if (!processor) {
    processor = createProcessor(remark, rehype)
    processors.set(plugins, processor)
  }
  const tree = processor.runSync(processor.parse(text), text)
  const elements = toJsxRuntime(tree as Parameters<typeof toJsxRuntime>[0], {
    Fragment,
    components,
    ignoreInvalidStyle: true,
    jsx,
    jsxs,
    passKeys: true,
    passNode: true,
  })
  drawn.set(text, { options, elements })
  return elements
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
  return draw(
    content,
    remarkPlugins ?? NO_PLUGINS,
    rehypePlugins ?? NO_PLUGINS,
    components ?? NO_COMPONENTS,
  )
})
