#!/usr/bin/env node
// Verifies the artifact a consumer actually receives.
//
// Unit tests run against src, so they cannot catch a broken exports map, a
// missing runtime dependency, or emitted specifiers Node can't resolve. This
// packs the package, runs arethetypeswrong over the tarball, then installs it
// into a throwaway fixture and both imports it under Node ESM and typechecks a
// consumer file under `moduleResolution: nodenext`.
//
// Packing MUST go through `pnpm pack`: the dist-facing `exports` map lives in
// `publishConfig`, and substituting those fields is a pnpm feature. `npm pack`
// leaves `exports` pointing at ./src/*.ts, which `files: ["dist"]` excludes —
// producing a tarball where every entrypoint fails to resolve.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const run = (cmd, args, cwd) =>
  execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })

// attw cannot type-resolve stylesheet entrypoints; they are not modules.
const CSS_ENTRYPOINTS = [
  'styles.css',
  'theme.css',
  'base.css',
  'fonts.css',
  'logviewer.css',
  'terminal.css',
  'ai.css',
  'app-frame.css',
  'app-frame/layout.css',
  'app-frame/navigation.css',
]

const uiPkg = JSON.parse(readFileSync(path.join(pkgDir, 'package.json'), 'utf8'))
const MONACO_EDITOR_VERSION = uiPkg.peerDependencies['monaco-editor']
const MARKDOWN_PEERS = Object.fromEntries(
  ['@streamdown/math', '@streamdown/mermaid', 'katex'].map((name) => [
    name,
    uiPkg.peerDependencies[name],
  ]),
)
// The terminal's xterm.js and addons: optional peers, as Monaco is for the editor.
const TERMINAL_PEERS = Object.fromEntries(
  Object.entries(uiPkg.peerDependencies).filter(([name]) => name.startsWith('@xterm/')),
)
// The entries the README tells a host to install MARKDOWN_PEERS for. A host
// that imports only the others installs none of them.
const MARKDOWN_ENTRIES = ['.', './ai', './graph', './file-explorer']

// How a module names another: statements a bundler loads with it, `import()` that it loads on
// demand, and the types a declaration references.
const SPECIFIERS = {
  static: [
    /^\s*import\s*(?:[^'"]*?\bfrom\s*)?["']([^"']+)["']/gm,
    /^\s*export\s*(?:type\s+)?(?:\*(?:\s*as\s+\w+)?|\{[^}]*\})\s*from\s*["']([^"']+)["']/gm,
  ],
  lazy: [/\bimport\(\s*["']([^"']+)["']\s*\)/g],
  types: [/^\/\/\/\s*<reference\s+types\s*=\s*["']([^"']+)["']/gm],
}
const specifiersOf = (source, kinds = Object.keys(SPECIFIERS)) =>
  kinds
    .flatMap((kind) => SPECIFIERS[kind])
    .flatMap((statement) => [...source.matchAll(statement)].map(([, spec]) => spec))

// npm force-includes README* and LICENSE* whatever `files` says, so a
// contributor-facing doc left in the package root reaches consumers.
const SHIPPED_PATHS = new Set(['dist', 'LICENSE', 'package.json', 'README.md'])

const fixture = mkdtempSync(path.join(tmpdir(), 'ui-pack-'))
let failed = false

try {
  console.log('• packing with pnpm (applies publishConfig)')
  run('pnpm', ['pack', '--pack-destination', fixture], pkgDir)
  const tarball = readdirSync(fixture).find((f) => f.endsWith('.tgz'))
  if (!tarball) {
    throw new Error('pnpm pack produced no tarball')
  }
  const tarballPath = path.join(fixture, tarball)

  console.log('• asserting the tarball ships only the allowlisted paths')
  const shipped = new Set(
    run('tar', ['-tzf', tarballPath], fixture)
      .split('\n')
      .map((entry) => entry.replace(/^package\//, '').split('/')[0])
      .filter(Boolean),
  )
  const unexpected = [...shipped].filter((entry) => !SHIPPED_PATHS.has(entry))
  if (unexpected.length) {
    throw new Error(`tarball ships unexpected paths: ${unexpected.sort().join(', ')}`)
  }

  console.log('• checking types resolution (arethetypeswrong)')
  console.log(
    // Resolved from PATH: package manager run-scripts put node_modules/.bin on it.
    run(
      'attw',
      [tarballPath, '--profile', 'esm-only', '--exclude-entrypoints', ...CSS_ENTRYPOINTS],
      pkgDir,
    )
      .trimEnd()
      .split('\n')
      .map((l) => `  ${l}`)
      .join('\n'),
  )

  writeFileSync(
    path.join(fixture, 'package.json'),
    JSON.stringify(
      {
        name: 'ui-pack-fixture',
        private: true,
        type: 'module',
        dependencies: {
          '@parallelworks/ui': `file:./${tarball}`,
          'react-hook-form': '7.91.0',
          react: '19.3.1',
          'react-dom': '19.3.1',
          // Matches the compiler the repo builds with, so the consumer check
          // exercises the same resolution behavior as our own type checks.
          typescript: '7.0.2',
          // React is a peer dependency, so a TypeScript consumer brings its own
          // React types — the package must not pin them for them.
          '@types/react': '19.3.0',
          '@types/react-dom': '19.3.0',
          // Optional peer: installed in the fixture so the editor entrypoint
          // type-resolves; consumers without it simply skip that subpath.
          'monaco-editor': MONACO_EDITOR_VERSION,
          // Optional peers for Markdown's math and diagrams: every entry that
          // renders Markdown resolves them, so the fixture installs them as a
          // host that renders Markdown does.
          ...MARKDOWN_PEERS,
          // Optional peers for the terminal, installed as a host with one does.
          ...TERMINAL_PEERS,
          // streamdown's public types (surfaced via ChatUIConfig's
          // markdownComponents) reference mermaid, whose declarations import
          // type-fest without declaring it; a strict consumer without
          // skipLibCheck needs it resolvable.
          'type-fest': '4.41.0',
        },
      },
      null,
      2,
    ),
  )

  console.log('• installing the tarball into a fixture (npm, as a consumer would)')
  run('npm', ['install', '--no-audit', '--no-fund', '--loglevel', 'error'], fixture)

  console.log('• bundling the frame styles from the installed package')
  // A direct stylesheet link must remain one request, without an import waterfall.
  const combinedCss = readFileSync(
    path.join(fixture, 'node_modules/@parallelworks/ui/dist/app-frame/app-frame.css'),
    'utf8',
  )
  if (combinedCss.includes('@import')) {
    throw new Error('published app-frame.css must inline its layout and navigation styles')
  }
  const frameCss = {}
  for (const [name, imports] of Object.entries({
    combined: ['app-frame.css'],
    split: ['app-frame/layout.css', 'app-frame/navigation.css'],
    layout: ['app-frame/layout.css'],
  })) {
    const entry = path.join(fixture, `${name}.css`)
    writeFileSync(
      entry,
      imports.map((subpath) => `@import '@parallelworks/ui/${subpath}';`).join('\n'),
    )
    const result = await build({
      configFile: false,
      root: fixture,
      logLevel: 'error',
      build: { write: false, rolldownOptions: { input: entry } },
    })
    const sheets = result.output.filter(
      (file) => file.type === 'asset' && file.fileName.endsWith('.css'),
    )
    if (sheets.length !== 1) throw new Error(`${name} frame import did not emit one stylesheet`)
    frameCss[name] = String(sheets[0].source)
    if (!frameCss[name].includes('@layer pw-ui{') || frameCss[name].includes('@import')) {
      throw new Error(`${name} frame stylesheet lost its layer or has unresolved imports`)
    }
  }
  if (frameCss.combined !== frameCss.split) {
    throw new Error('combined and separate frame imports produce different styles')
  }
  if (/\.pw-frame-nav-(item|icon|label|badge)\b/.test(frameCss.layout)) {
    throw new Error('layout-only frame import includes optional navigation item styles')
  }
  if (!frameCss.combined.includes('.pw-frame-nav-item')) {
    throw new Error('combined frame import is missing navigation item styles')
  }
  for (const selector of [
    '.pw-frame-sidebar',
    '.pw-frame-drawer',
    '.pw-frame-toggle',
    '.pw-frame-skip',
  ]) {
    if (!frameCss.layout.includes(selector)) {
      throw new Error(`layout-only frame import is missing ${selector}`)
    }
  }

  console.log('• asserting the standalone stylesheet is layered')
  const css = readFileSync(
    path.join(fixture, 'node_modules/@parallelworks/ui/dist/styles.css'),
    'utf8',
  )
  // Rules live in the pw-ui layer so the sheet loads in any order beside a
  // host's own stylesheets.
  if (!css.includes('@layer pw-ui{')) {
    throw new Error('dist/styles.css lost its pw-ui layer wrapper')
  }
  for (const needle of [
    '.logo-loader-ring{',
    '.bg-background',
    '.divide-border',
    '--color-background:',
  ]) {
    if (!css.includes(needle)) {
      throw new Error(`dist/styles.css is missing ${needle}`)
    }
  }

  console.log('• asserting fonts.css ships the fonts it references')
  const stylesDir = path.join(fixture, 'node_modules/@parallelworks/ui/dist/styles')
  const fontsCss = readFileSync(path.join(stylesDir, 'fonts.css'), 'utf8')
  for (const [, url] of fontsCss.matchAll(/url\('\.\/([^']+)'\)/g)) {
    if (!existsSync(path.join(stylesDir, url))) {
      throw new Error(`dist/styles/fonts.css references missing ${url}`)
    }
  }

  console.log('• asserting the editor ships the workers it references')
  const editorDir = path.join(fixture, 'node_modules/@parallelworks/ui/dist/editor')
  const workersJs = readFileSync(path.join(editorDir, 'workers.js'), 'utf8')
  const workerUrls = [...workersJs.matchAll(/new URL\("([^"]+)", import\.meta\.url\)/g)].map(
    ([, url]) => url,
  )
  // Editor, JSON and YAML. A root-absolute URL would resolve against the
  // consumer's site, where the file was never copied.
  if (workerUrls.length !== 3) {
    throw new Error(`dist/editor/workers.js references ${workerUrls.length} workers, expected 3`)
  }
  for (const url of workerUrls) {
    if (!url.startsWith('../') || !existsSync(path.join(editorDir, url))) {
      throw new Error(`dist/editor/workers.js references missing or absolute ${url}`)
    }
  }

  console.log("• asserting KaTeX's stylesheet and fonts resolve, and load only with KaTeX")
  // KaTeX's module imports its sheet by package name, so a host's bundler loads
  // it from the installed katex; a sheet or font that fails to resolve there
  // leaves every formula printed twice. The renderer reaches that module only
  // by a dynamic import, so the bundler splits KaTeX and its sheet into a chunk
  // that markdown without math never loads.
  const components = path.join(fixture, 'node_modules/@parallelworks/ui/dist/components')
  const importsOf = (file, dir = components) =>
    [
      ...readFileSync(path.join(dir, file), 'utf8').matchAll(/^import (?:.+ from )?"([^"]+)";$/gm),
    ].map(([, spec]) => spec)
  const markdownKatex = path.join(components, 'markdownKatex.js')
  if (!importsOf('markdownKatex.js').includes('katex/dist/katex.min.css')) {
    throw new Error('dist/components/markdownKatex.js no longer imports the KaTeX stylesheet')
  }
  for (const file of ['MarkdownImpl.js', 'markdownCache.js', 'markdownMath.js']) {
    const eager = importsOf(file).filter((spec) => /katex|@streamdown\/math/i.test(spec))
    if (eager.length) {
      throw new Error(`dist/components/${file} imports ${eager.join(', ')} up front`)
    }
  }
  if (
    !readFileSync(path.join(components, 'markdownMath.js'), 'utf8').includes(
      'import("./markdownKatex.js")',
    )
  ) {
    throw new Error('dist/components/markdownMath.js no longer loads KaTeX on demand')
  }
  const katexCss = createRequire(markdownKatex).resolve('katex/dist/katex.min.css')
  const fontUrls = [...readFileSync(katexCss, 'utf8').matchAll(/url\(([^)]+)\)/g)].map(
    ([, url]) => url,
  )
  if (!fontUrls.length) {
    throw new Error('the KaTeX stylesheet references no fonts')
  }
  for (const url of fontUrls) {
    if (!existsSync(path.join(path.dirname(katexCss), url))) {
      throw new Error(`the KaTeX stylesheet references missing ${url}`)
    }
  }

  console.log(
    '• asserting the log viewer and list filters load the date picker only when a date filter opens',
  )
  // The calendar outweighs the rest of the log viewer and a list's filter bar, and most of them
  // never show a date filter.
  const dist = path.join(fixture, 'node_modules/@parallelworks/ui/dist')
  // The dist files a module reaches and the packages they import: by static imports, as a bundler
  // loads them with it, and with `lazy` by `import()` too, which a bundler resolves for the build.
  const reachOf = (start, { lazy = false } = {}) => {
    const reached = new Set([start])
    const packages = new Set()
    for (const file of reached) {
      const kinds = lazy ? ['static', 'lazy'] : ['static']
      for (const spec of specifiersOf(readFileSync(file, 'utf8'), kinds)) {
        if (!spec.startsWith('.')) {
          packages.add(spec)
        } else if (spec.endsWith('.js')) {
          reached.add(path.resolve(path.dirname(file), spec))
        }
      }
    }
    return { reached, packages }
  }
  const staticReach = (shown) => reachOf(path.join(dist, shown))
  const datePicker = path.join(components, 'DatePicker.js')
  const loader = path.join(components, 'lazyDatePicker.js')
  for (const shown of ['logviewer/LogViewer.js', 'list/ListFilterBar.js']) {
    const { reached } = staticReach(shown)
    if (reached.has(datePicker)) {
      throw new Error(`dist/${shown} reaches the date picker by a static import`)
    }
    if (!reached.has(loader)) {
      throw new Error(
        `dist/${shown} no longer loads the date picker through components/lazyDatePicker.js`,
      )
    }
  }
  if (!readFileSync(loader, 'utf8').includes('import("./DatePicker.js")')) {
    throw new Error('dist/components/lazyDatePicker.js no longer loads the date picker on demand')
  }

  console.log('• asserting a page that shows one brand logo ships no other')
  // A bundler never splits a module across chunks, so every logo defined in the module a page
  // imports, or reached from it, ships with that page.
  const brandBarrel = path.join(dist, 'brandIcons.js')
  const barrelSource = readFileSync(brandBarrel, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\/\/.*$/gm, '')
  const reexport = /^import \{ (\w+) \} from "\.\/brand-icons\/\1\.js";$/gm
  const logos = [...barrelSource.matchAll(reexport)].map(([, name]) =>
    path.join(dist, 'brand-icons', `${name}.js`),
  )
  if (
    !logos.length ||
    barrelSource
      .replace(reexport, '')
      .replace(/^export \{[\w\s,]*\};$/m, '')
      .trim()
  ) {
    throw new Error(
      'dist/brandIcons.js defines logos itself instead of re-exporting each from its own module in dist/brand-icons',
    )
  }
  for (const logo of logos) {
    const { reached } = reachOf(logo, { lazy: true })
    const others = [brandBarrel, ...logos].filter((file) => file !== logo && reached.has(file))
    if (others.length) {
      throw new Error(
        `dist/${path.relative(dist, logo)} reaches ${others.map((file) => `dist/${path.relative(dist, file)}`).join(', ')}`,
      )
    }
  }

  console.log(
    '• asserting a transcript loads the log viewer only when a command opens, and an approval draws without the transcript',
  )
  // A transcript's calls draw folded, and the log viewer with its virtualizer and color parser
  // shows only in a command's opened output. A host that shows approvals alone takes none of the
  // transcript's other parts.
  const agent = 'ai/components/agent'
  const logViewerJs = path.join(dist, 'logviewer/LogViewer.js')
  const commandOutput = path.join(dist, agent, 'CommandOutput.js')
  const transcriptJs = path.join(dist, agent, 'AgentMessageParts.js')
  const viewerPackages = ['@tanstack/react-virtual', 'anser']
  const assertDefers = (shown, deferred) => {
    const { reached, packages } = staticReach(shown)
    for (const file of deferred) {
      if (reached.has(file)) {
        throw new Error(
          `dist/${shown} reaches dist/${path.relative(dist, file)} by a static import`,
        )
      }
    }
    const eager = viewerPackages.filter((name) => packages.has(name))
    if (eager.length) {
      throw new Error(`dist/${shown} imports ${eager.join(', ')} up front`)
    }
    return reached
  }
  if (!assertDefers(`${agent}/AgentMessageParts.js`, [logViewerJs]).has(commandOutput)) {
    throw new Error(
      `dist/${agent}/AgentMessageParts.js no longer draws a command's output through CommandOutput.js`,
    )
  }
  if (!readFileSync(commandOutput, 'utf8').includes('import("../../../logviewer/LogViewer.js")')) {
    throw new Error(`dist/${agent}/CommandOutput.js no longer loads the log viewer on demand`)
  }
  if (
    !readFileSync(path.join(dist, 'ai/index.js'), 'utf8').includes(
      'from "./components/agent/ApprovalBlock.js"',
    )
  ) {
    throw new Error('dist/ai/index.js no longer exports ApprovalBlock from its own module')
  }
  assertDefers(`${agent}/ApprovalBlock.js`, [transcriptJs, commandOutput, logViewerJs])

  console.log("• asserting the chat loads what shows only after a click when it's about to show")
  // A host's chat draws its layout, thread, composer and toolbar chips at once. The share dialog,
  // a picker's list, the effort slider and a narrow list's drawer show only after a click, and
  // together outweigh much of what draws, so each loads apart, from the module named beside it.
  const deferred = {
    'ai/components/ShareDialogImpl.js': ['ai/components/ShareDialog.js', './ShareDialogImpl.js'],
    'components/Combobox.js': ['components/LazyCombobox.js', './Combobox.js'],
    'components/Drawer.js': ['ai/ui/ConversationSidebar.js', '../../components/Drawer.js'],
    'ai/components/agent/EffortSlider.js': [
      'ai/components/agent/EffortPicker.js',
      './EffortSlider.js',
    ],
  }
  // What only the deferred modules import, among them base-ui's parts behind them.
  const deferredPackages = [
    '@base-ui/react/drawer',
    '@base-ui/react/select',
    '@base-ui/react/slider',
  ]
  for (const shown of [
    'ai/components/ChatLayout.js',
    'ai/components/ChatThread.js',
    'ai/components/ChatEmptyState.js',
    'ai/components/SessionView.js',
    'ai/components/ComposerChrome.js',
    'ai/components/agent/EffortPicker.js',
    'ai/ui/ConversationSidebar.js',
  ]) {
    const { reached, packages } = staticReach(shown)
    for (const module of Object.keys(deferred)) {
      if (reached.has(path.join(dist, module))) {
        throw new Error(`dist/${shown} reaches dist/${module} by a static import`)
      }
    }
    for (const name of deferredPackages) {
      if (packages.has(name)) {
        throw new Error(`dist/${shown} reaches ${name} by a static import`)
      }
    }
  }
  for (const [module, [from, spec]] of Object.entries(deferred)) {
    if (!readFileSync(path.join(dist, from), 'utf8').includes(`import("${spec}")`)) {
      throw new Error(`dist/${from} no longer loads dist/${module} on demand`)
    }
  }
  for (const [picker, opener] of [
    ['ai/components/ModelSelector.js', 'components/LazyCombobox.js'],
    ['ai/components/AllocationSelector.js', 'components/LazyCombobox.js'],
    ['ai/components/ChatThread.js', 'ai/components/ShareDialog.js'],
  ]) {
    if (!staticReach(picker).reached.has(path.join(dist, opener))) {
      throw new Error(`dist/${picker} no longer loads what it opens through dist/${opener}`)
    }
  }

  console.log(
    "• asserting a page's header, a list's filters and a create dialog load the Combobox only when a picker opens",
  )
  // The breadcrumbs' switcher in every page's header, a filter chip's searchable value and a
  // create dialog's property pills are buttons whose list opens now and then; a host keeps a
  // closed create dialog on a page too. The Combobox and base-ui's combobox behind it outweigh
  // all of them, so each loads it through LazyCombobox.
  const comboboxJs = path.join(dist, 'components/Combobox.js')
  const lazyComboboxJs = path.join(dist, 'components/LazyCombobox.js')
  for (const shown of [
    'components/Breadcrumbs.js',
    'components/PageHeader.js',
    'list/ListFilterBar.js',
    'list/ListPage.js',
    'components/CreateModal.js',
  ]) {
    const { reached } = staticReach(shown)
    if (reached.has(comboboxJs)) {
      throw new Error(`dist/${shown} reaches dist/components/Combobox.js by a static import`)
    }
    if (!reached.has(lazyComboboxJs)) {
      throw new Error(
        `dist/${shown} no longer opens its pickers through components/LazyCombobox.js`,
      )
    }
  }

  console.log('• asserting the headless entries reach no DOM-only package or stylesheet')
  // A host with no DOM imports them, and a bundler that keeps everything an entry
  // reaches would hand that host the components and their dependencies with it.
  // Each entry names the packages it may reach, none of which needs a DOM. The
  // declarations are walked too, so a type-only import of a component's module
  // can't bring a package's types to a host that has none of it installed.
  for (const [entry, packages] of Object.entries({
    'ai/headless': [],
    headless: ['react', 'luxon', 'dequal'],
  })) {
    for (const extension of ['.js', '.d.ts']) {
      const start = path.join(fixture, `node_modules/@parallelworks/ui/dist/${entry}${extension}`)
      const reachedFrom = new Map([[start, null]])
      for (const file of reachedFrom.keys()) {
        for (const spec of specifiersOf(readFileSync(file, 'utf8'))) {
          if (packages.some((name) => spec === name || spec.startsWith(`${name}/`))) {
            continue
          }
          if (!spec.startsWith('.') || !spec.endsWith('.js')) {
            const chain = [spec]
            for (let at = file; at; at = reachedFrom.get(at)) {
              chain.unshift(path.relative(path.dirname(start), at))
            }
            throw new Error(`${entry}${extension} reaches ${spec}: ${chain.join(' → ')}`)
          }
          // A declaration names the module it describes, as ./parts.js for ./parts.d.ts.
          const next = path.resolve(path.dirname(file), spec.replace(/\.js$/, extension))
          if (!reachedFrom.has(next)) {
            reachedFrom.set(next, file)
          }
        }
      }
    }
  }

  console.log("• asserting only the entries the README names reach Markdown's optional peers")
  // A bundler resolves every import an entry reaches, lazy ones too, so an
  // entry that starts rendering Markdown breaks a host without the peers.
  const uiDir = path.join(fixture, 'node_modules/@parallelworks/ui')
  const reachesPeer = (entry) =>
    [...reachOf(path.join(uiDir, entry), { lazy: true }).packages].some((spec) =>
      Object.keys(MARKDOWN_PEERS).some((name) => spec === name || spec.startsWith(`${name}/`)),
    )
  const markdownEntries = Object.entries(uiPkg.publishConfig.exports)
    .filter(([, target]) => typeof target === 'object' && reachesPeer(target.import))
    .map(([subpath]) => subpath)
  if (markdownEntries.sort().join() !== [...MARKDOWN_ENTRIES].sort().join()) {
    throw new Error(
      `entries reaching Markdown's peers are ${markdownEntries.join(', ')}, the README names ${MARKDOWN_ENTRIES.join(', ')}`,
    )
  }

  console.log('• importing every entrypoint under Node ESM')
  writeFileSync(
    path.join(fixture, 'smoke.mjs'),
    [
      "import * as root from '@parallelworks/ui'",
      "import * as rootHeadless from '@parallelworks/ui/headless'",
      "import * as icons from '@parallelworks/ui/icons'",
      "import * as brandIcons from '@parallelworks/ui/brand-icons'",
      "import * as appFrame from '@parallelworks/ui/app-frame'",
      "import * as theme from '@parallelworks/ui/theme'",
      "import * as logviewer from '@parallelworks/ui/logviewer'",
      "import * as graph from '@parallelworks/ui/graph'",
      "import * as fileExplorer from '@parallelworks/ui/file-explorer'",
      "import * as access from '@parallelworks/ui/access'",
      "import * as list from '@parallelworks/ui/list'",
      "import * as editor from '@parallelworks/ui/editor'",
      "import * as form from '@parallelworks/ui/form'",
      "import * as ai from '@parallelworks/ui/ai'",
      "import * as headless from '@parallelworks/ui/ai/headless'",
      "import * as openai from '@parallelworks/ui/ai/openai'",
      "import * as mock from '@parallelworks/ui/ai/mock'",
      'const need = (mod, name, key) => {',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: this line is source for the generated script, which interpolates
      '  if (!(key in mod)) throw new Error(`${name} is missing export ${key}`)',
      '}',
      "need(appFrame, 'app-frame', 'AppFrame')",
      "need(appFrame, 'app-frame', 'AppFrameNavItem')",
      "need(appFrame, 'app-frame', 'AppFrameToggle')",
      "need(root, 'root', 'deriveTheme')",
      "need(root, 'root', 'Table')",
      "need(root, 'root', 'Loader')",
      "need(root, 'root', 'Modal')",
      "need(root, 'root', 'ConfirmModal')",
      "need(root, 'root', 'CreateModal')",
      "need(root, 'root', 'StatusBadge')",
      "need(root, 'root', 'Tooltip')",
      "need(root, 'root', 'InfoTip')",
      "need(root, 'root', 'HoverCard')",
      "need(root, 'root', 'Popover')",
      "need(root, 'root', 'Drawer')",
      "need(root, 'root', 'Combobox')",
      "need(root, 'root', 'buttonClasses')",
      "need(root, 'root', 'Select')",
      "need(root, 'root', 'Switch')",
      "need(root, 'root', 'Section')",
      "need(root, 'root', 'Tabs')",
      "need(root, 'root', 'Skeleton')",
      "need(root, 'root', 'RefreshButton')",
      "need(root, 'root', 'NumberInput')",
      "need(root, 'root', 'DatePicker')",
      "need(root, 'root', 'Meter')",
      "need(root, 'root', 'ProgressBar')",
      "need(root, 'root', 'RelativeTime')",
      "need(root, 'root', 'useClock')",
      "need(root, 'root', 'ExternalLink')",
      "need(root, 'root', 'formatBytes')",
      "need(root, 'root', 'formatDuration')",
      "need(root, 'root', 'Callout')",
      "need(root, 'root', 'EmptyState')",
      "need(root, 'root', 'DescriptionList')",
      "need(root, 'root', 'RunStatusIcon')",
      "need(root, 'root', 'UIProvider')",
      "need(root, 'root', 'useRunFile')",
      "need(rootHeadless, 'headless', 'UIStringsProvider')",
      "for (const name of ['formatDuration', 'formatDateTime', 'useClock', 'useLocale', 'useStrings']) {",
      "  need(rootHeadless, 'headless', name)",
      '  if (rootHeadless[name] !== root[name]) {',
      "    throw new Error('. and headless export different copies of ' + name)",
      '  }',
      '}',
      "need(logviewer, 'logviewer', 'LogViewer')",
      "need(graph, 'graph', 'DependencyGraph')",
      "need(fileExplorer, 'fileExplorer', 'FileExplorer')",
      "need(fileExplorer, 'fileExplorer', 'FileExplorerProvider')",
      "need(fileExplorer, 'fileExplorer', 'CorsError')",
      "need(access, 'access', 'AccessDrawer')",
      "need(graph, 'graph', 'DependencyGraphPreview')",
      "need(root, 'root', 'useContextMenu')",
      "need(list, 'list', 'assembleRowMenu')",
      "need(list, 'list', 'NameCell')",
      "need(list, 'list', 'ListSkeleton')",
      "need(editor, 'editor', 'Editor')",
      "need(editor, 'editor', 'EditorField')",
      "need(editor, 'editor', 'FormCodePanel')",
      "need(editor, 'editor', 'setupMonacoWorkers')",
      "need(form, 'form', 'DynamicForm')",
      "need(form, 'form', 'initializeValues')",
      "need(ai, 'ai', 'ChatProvider')",
      "need(ai, 'ai', 'ChatAdapterError')",
      "need(ai, 'ai', 'chatReducer')",
      "need(headless, 'ai/headless', 'applyPartDelta')",
      "need(headless, 'ai/headless', 'toolHeaderFor')",
      "for (const name of ['chatReducer', 'createPasteCards', 'splitPastes', 'defaultModel', 'defaultAllocation', 'createTakeBack', 'joinTakenBack']) {",
      "  need(headless, 'ai/headless', name)",
      '  if (headless[name] !== ai[name]) {',
      "    throw new Error('ai and ai/headless export different copies of ' + name)",
      '  }',
      '}',
      "need(openai, 'ai/openai', 'createOpenAICompatibleStream')",
      "need(mock, 'ai/mock', 'createMockChatAdapter')",
      "if (typeof mock.createMockChatAdapter().streamCompletion !== 'function') {",
      "  throw new Error('mock adapter is not usable')",
      '}',
      "if (typeof root.Table.Item !== 'function') {",
      "  throw new Error('Table.Item static is missing')",
      '}',
      "need(theme, 'theme', 'deriveTheme')",
      "need(theme, 'theme', 'THEME_PRESETS')",
      "need(theme, 'theme', 'applyTheme')",
      "need(theme, 'theme', 'generateTheme')",
      "need(theme, 'theme', 'fitSeed')",
      "need(root, 'root', 'ThemeEditor')",
      "need(icons, 'icons', 'AddIcon')",
      "need(icons, 'icons', 'SuccessCheckmark')",
      "need(brandIcons, 'brand-icons', 'GitHubIcon')",
      "const vars = theme.deriveTheme({ interface: { base: '#ffffff', accent: '#06354f' } })",
      "if (!vars['--theme-app-bg']) {",
      "  throw new Error('deriveTheme produced no --theme-app-bg')",
      '}',
      "console.log('entrypoints import and deriveTheme derives')",
    ].join('\n'),
  )
  console.log(`  ${run('node', ['smoke.mjs'], fixture).trim()}`)

  console.log('• typechecking a consumer against the shipped .d.ts')
  writeFileSync(
    path.join(fixture, 'consumer.ts'),
    [
      "import { AppFrame, type AppFrameProps } from '@parallelworks/ui/app-frame'",
      "import { Terminal, type TerminalConnection, type TerminalProps } from '@parallelworks/ui/terminal'",
      'export const terminalProps = (connection: TerminalConnection): TerminalProps => ({ connection, colorScheme: "dark" })',
      'export const terminal = Terminal',
      'export const frameProps: AppFrameProps = { navigation: null, children: null }',
      'export const frame = AppFrame',
      "import { deriveTheme, parseTheme, schemeFor, THEME_PRESETS } from '@parallelworks/ui/theme'",
      "import type { Theme, ThemeVariables } from '@parallelworks/ui/theme'",
      "import { AddIcon, TrashIcon, type IconType } from '@parallelworks/ui/icons'",
      "import { GitHubIcon } from '@parallelworks/ui/brand-icons'",
      "const theme: Theme = { version: 1, light: { interface: { base: '#ffffff', accent: '#06354f' } } }",
      "export const vars: ThemeVariables = deriveTheme(schemeFor(theme, 'dark'))",
      'export const parsed = parseTheme(JSON.stringify(theme)).ok',
      'export const presets = THEME_PRESETS.map(p => p.name)',
      'export const icons: IconType[] = [AddIcon, TrashIcon, GitHubIcon]',
      "import type { ChatAdapter, ChatMessage, Conversation } from '@parallelworks/ui/ai'",
      "import { createMockChatAdapter } from '@parallelworks/ui/ai/mock'",
      'const adapter: ChatAdapter = createMockChatAdapter()',
      'export const ids = (c: Conversation): string[] =>',
      '  c.messages.map((m: ChatMessage) => m.id)',
      'export const models = () => adapter.models.list()',
      "import { createPasteCards, defaultModel, finalizeParts, joinPastes, type MessagePart, type PasteCard } from '@parallelworks/ui/ai/headless'",
      'export const settled = (parts: MessagePart[]): MessagePart[] => finalizeParts(parts)',
      "let box = ''",
      'export const pasteCards = createPasteCards({',
      '  pastes: () => ({ inlineMaxBytes: 1000, upload: async () => ({ unsupported: true }) }),',
      '  input: () => box,',
      '  setInput: (value: string) => { box = value },',
      '  onCardsChange: (cards: PasteCard[]) => cards,',
      '})',
      'export const message = joinPastes(box, pasteCards.takeCards())',
      'export const model: string | null = defaultModel({ models: [], providerIssues: [], current: null, stored: null })',
      "import { createTakeBack, joinTakenBack, type ComposerRecall, type RecalledMessage } from '@parallelworks/ui/ai/headless'",
      'const recall: ComposerRecall = { available: true, take: async (): Promise<RecalledMessage[]> => [] }',
      'export const takeBack = createTakeBack({',
      '  recall: () => recall,',
      "  box: () => ({ holds: () => box !== '', put: (text: string) => { box = joinTakenBack(text, box) } }),",
      '})',
      "export const tookBack: boolean = takeBack.handleKey({ key: 'ArrowUp' }, box)",
      "import { formatDuration, type UIStrings, UIStringsProvider, useClock, useLocale, useStrings } from '@parallelworks/ui/headless'",
      'export const useAge = (at: number): string => {',
      '  const t = useStrings().time',
      '  const locale: string | undefined = useLocale()',
      '  return useClock((now) => (now - at < 60_000 ? t.now : formatDuration(now - at, locale)))',
      '}',
      "export const minutes: UIStrings['time']['minutes'] = (n) => String(n)",
      'export const stringsProvider = UIStringsProvider',
      "export const germanStrings: Parameters<typeof UIStringsProvider>[0] = { locale: 'de-DE', children: null }",
    ].join('\n'),
  )
  writeFileSync(
    path.join(fixture, 'tsconfig.json'),
    JSON.stringify(
      {
        compilerOptions: {
          // nodenext is the strict case: it holds the package's exports map and
          // emitted specifiers to Node's ESM resolution rules.
          module: 'nodenext',
          moduleResolution: 'nodenext',
          target: 'es2022',
          lib: ['dom', 'esnext'],
          jsx: 'react-jsx',
          strict: true,
          noEmit: true,
        },
        files: ['consumer.ts'],
      },
      null,
      2,
    ),
  )
  run(path.join(fixture, 'node_modules/.bin/tsc'), ['-p', 'tsconfig.json'], fixture)
  console.log('  consumer typechecks under module: nodenext')

  console.log('\n✓ the published tarball is consumable')
} catch (err) {
  failed = true
  console.error('\n✗ pack verification failed\n')
  const out = `${err.stdout ?? ''}${err.stderr ?? ''}`.trim()
  console.error(out || err.message)
} finally {
  rmSync(fixture, { recursive: true, force: true })
}

process.exit(failed ? 1 : 0)
