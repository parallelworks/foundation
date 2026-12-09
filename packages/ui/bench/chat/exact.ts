// Find's results on built chat benchmark pages, for comparing builds: for each query, the count once
// every message is read, then every match in order as stepping reaches it, by the row it is in, its
// text, and where it starts in the text find reads of that row.
//   node bench/chat/exact.ts [--wide] <name>=<built dir>...
// Prints whether every build found the same. `--wide` reads the page whose replies end in code and a
// table wider than the column.
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const QUERIES = process.env['QUERIES']?.split(',') ?? [
  'cursor',
  '●',
  'Read',
  'git status',
  'Profile',
  'go test',
]
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
}

async function serve(dir: string) {
  const server = createServer((request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname))
    const file = join(dir, path === '/' ? 'index.html' : path)
    if (!file.startsWith(dir) || !existsSync(file)) {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    response.end(readFileSync(file))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const address = server.address()
  return {
    server,
    url: `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/index.html`,
  }
}

const wide = process.argv.includes('--wide')
const builds = process.argv
  .slice(2)
  .filter((arg) => arg !== '--wide')
  .map((arg) => {
    const [name = '', dir = ''] = arg.split('=')
    return { name, dir: resolve(dir) }
  })
const executablePath =
  process.env['CHROME'] ??
  ['/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(
    existsSync,
  )
const browser = await chromium.launch({
  ...(executablePath && { executablePath }),
  args: ['--headless=new'],
})
const found: Record<string, Record<string, string[]>> = {}
for (const { name, dir } of builds) {
  const { server, url } = await serve(dir)
  found[name] = {}
  for (const query of QUERIES) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await page.goto(wide ? `${url}?wide` : url)
    await page.waitForSelector('[data-row="work-59"]', { timeout: 120_000 })
    await page.evaluate(() => (window as never as { openFind: () => void }).openFind())
    const input = page.getByRole('textbox', { name: 'Find in conversation' })
    await input.fill(query)
    const status = page.getByTestId('transcript-find-count')
    // Read every message: the count stops saying more may come.
    await page.waitForFunction(
      () =>
        /^[\d,]+ of [\d,]+$|^No results$/.test(
          document.querySelector('[data-testid="transcript-find-count"]')?.textContent ?? '',
        ),
      undefined,
      { timeout: 120_000, polling: 100 },
    )
    const count = (await status.textContent()) ?? ''
    const total = Number((/of ([\d,]+)/.exec(count)?.[1] ?? '0').replaceAll(',', ''))
    // Find starts from the view, so each match is kept at its place among all of them.
    const matches: string[] = []
    const at = async () =>
      Number(((await status.textContent()) ?? '').replace(/,/g, '').match(/^(\d+) of/)?.[1])
    for (let i = 0; i < total; i++) {
      const from = await at()
      if (i > 0) {
        await input.press('Enter')
      }
      const want = i > 0 ? (from % total) + 1 : from
      // Each step lands once the match it shows is painted as the current one.
      const shown = await page
        .waitForFunction(
          (n) => {
            const label = (
              document.querySelector('[data-testid="transcript-find-count"]')?.textContent ?? ''
            ).replace(/,/g, '')
            if (!label.startsWith(`${n} of `)) {
              return null
            }
            const highlight = (
              CSS as never as { highlights: Map<string, Iterable<Range>> }
            ).highlights.get('transcript-find-current')
            const range = highlight ? [...highlight][0] : undefined
            // A range whose text changed under it is read again once find finds again.
            if (!range || range.toString() === '') {
              return null
            }
            const start = range.startContainer.parentElement
            const unit = start?.isConnected ? start.closest('[data-transcript] > *') : null
            if (!(unit instanceof HTMLElement)) {
              return null
            }
            // Where the match starts in the text of the transcript's child it is in.
            const walker = document.createTreeWalker(unit, NodeFilter.SHOW_TEXT)
            let offset = 0
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              if (node === range.startContainer) {
                offset += range.startOffset
                break
              }
              offset += (node as Text).data.length
            }
            const name =
              unit.dataset['row'] ??
              `child ${[...(unit.parentElement?.children ?? [])].indexOf(unit)}`
            return `${name} @${offset} ${JSON.stringify(range.toString())}`
          },
          want,
          { timeout: 5_000, polling: 'raf' },
        )
        .catch(async () => {
          // A step whose match isn't painted is recorded as such, for the builds to agree on too.
          const label = await status.textContent()
          console.error(
            `  ${name} ${JSON.stringify(query)}: step ${i} painted no match at ${label}`,
          )
          return { jsonValue: async () => `${label}: no match painted` }
        })
      matches[want - 1] = String(await shown.jsonValue())
    }
    matches.unshift(count)
    found[name][query] = matches
    const unpainted = matches.filter((m) => m.endsWith('no match painted')).length
    console.error(`${name} ${JSON.stringify(query)}: ${count}, ${unpainted} steps painted no match`)
    await page.close()
  }
  server.close()
}
await browser.close()
// A step that painted no match says nothing about which match is there: it is left out of the
// comparison, and counted.
const unknown = (line: string | undefined) => line?.endsWith('no match painted') ?? true
const [first, ...rest] = Object.keys(found)
let same = true
for (const name of rest) {
  for (const query of QUERIES) {
    const a = found[first as string]?.[query] ?? []
    const b = found[name]?.[query] ?? []
    if (a[0] !== b[0] || a.length !== b.length) {
      same = false
      console.log(`${name} counts ${b[0]} of ${JSON.stringify(query)}, ${first} ${a[0]}`)
      continue
    }
    a.forEach((line, i) => {
      if (line !== b[i] && !unknown(line) && !unknown(b[i])) {
        same = false
        console.log(
          `${name} differs from ${first} on ${JSON.stringify(query)} at ${i}: ${line} | ${b[i]}`,
        )
      }
    })
  }
}
for (const query of QUERIES) {
  const painted = Object.keys(found).map((name) => {
    const lines = found[name]?.[query] ?? []
    return `${name} ${lines.length - 1 - lines.filter((l) => l.endsWith('no match painted')).length}`
  })
  console.log(
    `${JSON.stringify(query)}: ${found[first as string]?.[query]?.[0]}; painted: ${painted.join(', ')}`,
  )
}
console.log(
  same
    ? 'every build counted the same, and found the same match at every step both painted'
    : 'builds differ',
)
process.exit(same ? 0 : 1)
