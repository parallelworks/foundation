// Measures built chat benchmark pages in headless Chrome, as a phone and a desktop, and prints the
// median and range of each measure per build.
//
//   node bench/chat/run.ts [--rounds 5] [--flows load,find] [--profiles phone,desktop] [--profile]
//     [--count] [--wide] [--json out.json] <name>=<built dir>...
//
// `--flows steps` also steps through every match of find as fast as frames allow, and counts the
// steps that showed no match. `--flows math` adds a reply with math once the session is drawn, then
// another, and times each until its formulas are typeset. `--flows bytes` sums what the page loaded,
// compressed, before a reply with math and after it. `--wide` ends each reply in code and a table
// wider than the column.
//
// Each round measures every build in turn, the first of them alternating, so a busy moment of the
// machine slows each about alike. Every time is taken in the page (frames, event and long-task
// timing) or from CDP (CPU profiles); Playwright's waits only decide when to stop. `--count` reads
// the class lists a build made with BENCH_COUNT merged as the page loaded.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { loadavg } from 'node:os'
import { extname, join, normalize, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { brotliCompressSync, gzipSync } from 'node:zlib'
import {
  type Browser,
  type BrowserContextOptions,
  type CDPSession,
  chromium,
  devices,
} from 'playwright-core'

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
}

const PROFILES: Record<string, { options: BrowserContextOptions; cpu: number }> = {
  phone: { options: devices['iPhone 15 Pro Max'] as BrowserContextOptions, cpu: 4 },
  desktop: { options: { viewport: { width: 1440, height: 900 } }, cpu: 1 },
}

/** The session's last reply, which shows once the transcript is drawn. */
const LAST = '[data-row="work-59"]'

/** Serves a built page on a free local port. */
async function serve(dir: string): Promise<{ server: Server; url: string }> {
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
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  return { server, url: `http://127.0.0.1:${port}/index.html` }
}

/** Notes, from the first script the page runs, long tasks, every frame while asked, and when the
 *  last line of the session is first on screen. */
function instrument(last: string) {
  const m = {
    longtasks: [] as { s: number; d: number }[],
    frames: [] as number[],
    recording: false,
    drawn: 0,
  }
  Object.assign(window, { __m: m })
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      m.longtasks.push({ s: e.startTime, d: e.duration })
    }
  }).observe({ type: 'longtask', buffered: true })
  const tick = (t: number) => {
    if (m.recording) {
      m.frames.push(t)
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  const seen = new MutationObserver(() => {
    if (!m.drawn && document.querySelector(last)) {
      seen.disconnect()
      requestAnimationFrame(() => {
        m.drawn = performance.now()
      })
    }
  })
  document.addEventListener('DOMContentLoaded', () =>
    seen.observe(document.body, { childList: true, subtree: true, characterData: true }),
  )
}

async function open(browser: Browser, profile: string) {
  const { options, cpu } = PROFILES[profile] as (typeof PROFILES)[string]
  const context = await browser.newContext(options)
  await context.addInitScript(instrument, LAST)
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  if (cpu > 1) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu })
  }
  return { context, page, cdp }
}

interface ProfileNode {
  id: number
  callFrame: { functionName: string; url: string }
  children?: number[]
}

/** Self time in a CPU profile, in ms, of the frames `pick` takes. */
function selfTime(
  profile: { nodes: ProfileNode[]; samples: number[]; timeDeltas: number[] },
  pick: (frame: ProfileNode['callFrame']) => boolean,
): number {
  const picked = new Set(profile.nodes.filter((n) => pick(n.callFrame)).map((n) => n.id))
  let us = 0
  profile.samples.forEach((id, i) => {
    if (picked.has(id)) {
      us += profile.timeDeltas[i + 1] ?? 0
    }
  })
  return us / 1000
}

async function startProfile(cdp: CDPSession) {
  await cdp.send('Profiler.enable')
  await cdp.send('Profiler.setSamplingInterval', { interval: 100 })
  await cdp.send('Profiler.start')
}

async function stopProfile(cdp: CDPSession) {
  const { profile } = await cdp.send('Profiler.stop')
  return profile as unknown as { nodes: ProfileNode[]; samples: number[]; timeDeltas: number[] }
}

const taskMs = async (cdp: CDPSession) => {
  const { metrics } = await cdp.send('Performance.getMetrics')
  return (metrics.find((m) => m.name === 'TaskDuration')?.value ?? 0) * 1000
}

type Sample = Record<string, number>

/** Loads the page cold: until the transcript is drawn, the time in the class merge, and the main
 *  thread's. */
async function load(browser: Browser, profile: string, url: string, profiled: boolean) {
  const { context, page, cdp } = await open(browser, profile)
  try {
    await cdp.send('Performance.enable')
    if (profiled) {
      await startProfile(cdp)
    }
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => (window as never as { __m: { drawn: number } }).__m.drawn, {
      timeout: 120_000,
      polling: 100,
    })
    await page.waitForTimeout(1500)
    const sample: Sample = {
      firstPaintMs: await page.evaluate(
        () => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? Number.NaN,
      ),
      drawnMs: await page.evaluate(() => (window as never as { __m: { drawn: number } }).__m.drawn),
      mainThreadMs: await taskMs(cdp),
    }
    if (profiled) {
      const cpu = await stopProfile(cdp)
      sample['cxMs'] = selfTime(cpu, (f) => /\/merge-[^/]*\.js$/.test(f.url))
    }
    return sample
  } finally {
    await context.close()
  }
}

/** What `cx` merged as the page loaded, read from a build made with BENCH_COUNT: calls, distinct
 *  class lists, and the hits tailwind-merge's cache of `size` lists would have had. */
async function count(browser: Browser, profile: string, url: string) {
  const { context, page } = await open(browser, profile)
  try {
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => (window as never as { __m: { drawn: number } }).__m.drawn, {
      timeout: 120_000,
      polling: 100,
    })
    await page.waitForTimeout(1500)
    const { merged, cxMerged } = await page.evaluate(() => {
      const w = window as never as { merged?: string[]; cxMerged?: string[] }
      return { merged: w.merged ?? [], cxMerged: w.cxMerged ?? [] }
    })
    const result: Sample = {
      calls: merged.length,
      distinct: new Set(merged).size,
      cxCalls: cxMerged.length,
      cxDistinct: new Set(cxMerged).size,
      cxNoSpace: cxMerged.filter((list) => !/\s/.test(list)).length,
    }
    for (const size of [500, 2000]) {
      result[`hits${size}`] = lruHits(merged, size)
    }
    return result
  } finally {
    await context.close()
  }
}

/** The hits of tailwind-merge's cache of `size` lists over `lists`: two generations of up to
 *  `size`, the older read through once the newer fills. An empty result is never a hit. */
function lruHits(lists: string[], size: number): number {
  let cache = new Map<string, boolean>()
  let previous = new Map<string, boolean>()
  let hits = 0
  const update = (key: string) => {
    cache.set(key, true)
    if (cache.size > size) {
      previous = cache
      cache = new Map()
    }
  }
  for (const list of lists) {
    if (list === '') {
      continue
    }
    if (cache.has(list)) {
      hits++
    } else if (previous.has(list)) {
      hits++
      update(list)
    } else {
      update(list)
    }
  }
  return hits
}

/** Opens find, types `query` a key every 200 ms, pauses 800 ms, then presses `key` five times
 *  700 ms apart, as a reader does: from each press to the next paint and to the current match
 *  changing on screen, and from opening find to the end the frames over 50 ms and the long tasks. */
async function find(
  browser: Browser,
  profile: string,
  url: string,
  query: string,
  key: string,
  profiled: boolean,
) {
  const { context, page, cdp } = await open(browser, profile)
  try {
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => (window as never as { __m: { drawn: number } }).__m.drawn, {
      timeout: 120_000,
      polling: 100,
    })
    await page.waitForTimeout(1500)
    await page.evaluate(() => {
      const m = (window as never as { __m: Record<string, unknown> }).__m
      const presses: { at: number; paint?: number; match?: number }[] = []
      m['presses'] = presses
      const typed: { at: number; paint?: number }[] = []
      m['typed-keys'] = typed
      m['frames'] = []
      m['from'] = performance.now()
      m['recording'] = true
      // Every message is read once the count stops saying more may match.
      const watchCount = new MutationObserver(() => {
        const count = document.querySelector('[data-testid="transcript-find-count"]')
        if (count && /^[\d,]+ of [\d,]+$/.test(count.textContent ?? '') && !m['indexed']) {
          m['indexed'] = performance.now()
          watchCount.disconnect()
        }
      })
      watchCount.observe(document.body, { childList: true, subtree: true, characterData: true })
      // The rows the list draws out of sight to read are added outside the transcript.
      new MutationObserver((records) => {
        for (const r of records) {
          const target = r.target as Element
          if (target.closest?.('[data-transcript]')) {
            continue
          }
          if (
            [...r.addedNodes].some((n) => n instanceof HTMLElement && n.hasAttribute('data-row'))
          ) {
            m['readerBatches'] = ((m['readerBatches'] as number | undefined) ?? 0) + 1
            m['readerLast'] = performance.now()
          }
        }
      }).observe(document.body, { childList: true, subtree: true })
      const current = () =>
        (CSS as never as { highlights: Map<string, unknown> }).highlights.get(
          'transcript-find-current',
        )
      window.addEventListener(
        'keydown',
        (e) => {
          if (e.key !== 'Enter') {
            // A key typed into the query: to the next paint.
            const key: { at: number; paint?: number } = { at: e.timeStamp }
            typed.push(key)
            const channel = new MessageChannel()
            channel.port1.onmessage = () => {
              key.paint = performance.now()
            }
            requestAnimationFrame(() => channel.port2.postMessage(0))
            return
          }
          const press: { at: number; paint?: number; match?: number } = { at: e.timeStamp }
          presses.push(press)
          const before = current()
          const channel = new MessageChannel()
          channel.port1.onmessage = () => {
            press.paint = performance.now()
          }
          requestAnimationFrame(() => channel.port2.postMessage(0))
          // The match changes once its highlight does, drawn in the frame after.
          const watch = () => {
            if (current() !== before) {
              requestAnimationFrame(() => {
                press.match = performance.now()
              })
              return
            }
            if (performance.now() - press.at < 5000) {
              requestAnimationFrame(watch)
            }
          }
          requestAnimationFrame(watch)
        },
        true,
      )
    })
    await cdp.send('Performance.enable')
    const before = await taskMs(cdp)
    if (profiled) {
      await startProfile(cdp)
    }
    await page.evaluate(() => {
      ;(window as never as { __m: Record<string, unknown> }).__m['opened'] = performance.now()
      ;(window as never as { openFind: () => void }).openFind()
    })
    const input = page.getByRole('textbox', { name: 'Find in conversation' })
    await input.waitFor()
    await input.pressSequentially(query, { delay: 200 })
    await page.evaluate(() => {
      ;(window as never as { __m: Record<string, unknown> }).__m['typed'] = performance.now()
    })
    await page.waitForTimeout(800)
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press(key)
      await page.waitForTimeout(700)
    }
    await page.waitForTimeout(500)
    const after = await taskMs(cdp)
    const cpu = profiled ? await stopProfile(cdp) : undefined
    await page.evaluate(() => {
      const m = (window as never as { __m: Record<string, unknown> }).__m
      m['recording'] = false
      m['to'] = performance.now()
    })
    // Lets the reader finish, untimed, so its end is known: no row drawn to read for a second.
    await page.waitForFunction(
      () => {
        const m = (window as never as { __m: Record<string, number | undefined> }).__m
        return performance.now() - (m['readerLast'] ?? 0) > 1000
      },
      undefined,
      { timeout: 120_000, polling: 250 },
    )
    const taken = await page.evaluate(() => {
      const m = (window as never as { __m: Record<string, unknown> }).__m
      const frames = m['frames'] as number[]
      const from = m['from'] as number
      const to = m['to'] as number
      const gaps = frames.slice(1).map((t, i) => t - (frames[i] as number))
      const presses = m['presses'] as { at: number; paint?: number; match?: number }[]
      const longtasks = (m['longtasks'] as { s: number; d: number }[]).filter(
        (t) => t.s >= from && t.s < to,
      )
      const typed = m['typed-keys'] as { at: number; paint?: number }[]
      return {
        typing: typed.map((k) => (k.paint ?? Number.NaN) - k.at),
        paint: presses.map((p) => (p.paint ?? Number.NaN) - p.at),
        match: presses.map((p) => (p.match ?? Number.NaN) - p.at),
        over50: gaps.filter((g) => g > 50).length,
        worstFrame: Math.max(0, ...gaps),
        longTasks: longtasks.length,
        longTaskMs: longtasks.reduce((sum, t) => sum + t.d, 0),
        longestTask: Math.max(0, ...longtasks.map((t) => t.d)),
        matched: presses.filter((p) => p.match !== undefined).length,
        indexed: ((m['indexed'] as number | undefined) ?? Number.NaN) - (m['typed'] as number),
        readerMs: ((m['readerLast'] as number | undefined) ?? Number.NaN) - (m['opened'] as number),
        readerBatches: (m['readerBatches'] as number | undefined) ?? 0,
        count: document.querySelector('[data-testid="transcript-find-count"]')?.textContent ?? '',
      }
    })
    const sample: Sample = {
      typingMedian: median(taken.typing),
      typingMax: Math.max(...taken.typing),
      typingOver50: taken.typing.filter((t) => t > 50).length,
      typingKeys: taken.typing.length,
      paintMedian: median(taken.paint),
      paintMax: Math.max(...taken.paint),
      matchMedian: median(taken.match),
      matchMax: Math.max(...taken.match),
      over50: taken.over50,
      worstFrame: taken.worstFrame,
      longTasks: taken.longTasks,
      longTaskMs: taken.longTaskMs,
      longestTask: taken.longestTask,
      matched: taken.matched,
      indexedMs: taken.indexed,
      readerMs: taken.readerMs,
      readerBatches: taken.readerBatches,
      mainThreadMs: after - before,
    }
    if (cpu) {
      sample['checkVisibilityMs'] = selfTime(cpu, (f) => f.functionName === 'checkVisibility')
    }
    console.error(`  ${profile} ${query}: ${taken.count}`)
    return sample
  } finally {
    await context.close()
  }
}

// How long a step through the matches waits for its match to show before the next.
const STEP_MS = 1000

/** Opens find on `query` once every turn is read, then steps through every match as fast as frames
 *  allow: the next Enter once a step shows its match, or after STEP_MS without. A step shows its
 *  match once the count names it and the current match's highlight is on text the reader sees:
 *  above the composer, on the screen and inside every box around it that clips, such as a code
 *  block that scrolls sideways. From the first Enter: the steps that showed no match, and of those
 *  the ones with the match in view but for a box it is scrolled out of sideways; the steps after
 *  which the page or anything around the transcript had scrolled sideways; each step to its match
 *  showing and to the next paint, the frames over 50 ms and the long tasks. The next paint is
 *  the browser's own Event Timing: a mark posted after the frame, as `find` takes it, waits behind
 *  keys pressed back to back. Event Timing reports only keys of 16 ms or more, so a step it leaves
 *  out counts as 16 ms. */
async function steps(browser: Browser, profile: string, url: string, query: string) {
  const { context, page } = await open(browser, profile)
  try {
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => (window as never as { __m: { drawn: number } }).__m.drawn, {
      timeout: 120_000,
      polling: 100,
    })
    await page.waitForTimeout(1500)
    await page.evaluate(() => (window as never as { openFind: () => void }).openFind())
    const input = page.getByRole('textbox', { name: 'Find in conversation' })
    await input.fill(query)
    await page.waitForFunction(
      () =>
        /^[\d,]+ of [\d,]+$/.test(
          document.querySelector('[data-testid="transcript-find-count"]')?.textContent ?? '',
        ),
      undefined,
      { timeout: 120_000, polling: 100 },
    )
    await page.waitForTimeout(500)
    const total = await page.evaluate(() => {
      type Step = { at: number; want: number; shown?: number; down?: boolean; page?: boolean }
      const m = (window as never as { __m: Record<string, unknown> }).__m
      const taken: Step[] = []
      m['steps'] = taken
      const timed: { at: number; d: number }[] = []
      m['timed'] = timed
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (e.name === 'keydown') {
            timed.push({ at: e.startTime, d: e.duration })
          }
        }
      }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit)
      m['frames'] = []
      m['from'] = performance.now()
      m['recording'] = true
      // A count that says more may match, for a moment after the list lets go of turns, still
      // names the match.
      const label = () =>
        (document.querySelector('[data-testid="transcript-find-count"]')?.textContent ?? '')
          .replace(/,/g, '')
          .match(/^(\d+) of (\d+)\+?$/)
      // Whether a box clips what it holds sideways, by the element: its style doesn't change.
      const clipping = new WeakMap<Element, boolean>()
      const clips = (el: Element) => {
        let clip = clipping.get(el)
        if (clip === undefined) {
          const style = getComputedStyle(el)
          clip = style.overflowX !== 'visible' && style.display !== 'inline'
          clipping.set(el, clip)
        }
        return clip
      }
      /** Whether all of rect is on the screen and inside each box from `from` to the transcript's
       *  that clips sideways. */
      const across = (rect: DOMRect, from: Element | null, log: Element) => {
        if (rect.left < 0 || rect.right > document.documentElement.clientWidth) {
          return false
        }
        for (let el = from; el && el !== log.parentElement; el = el.parentElement) {
          if (clips(el)) {
            const left = el.getBoundingClientRect().left + el.clientLeft
            if (rect.left < left - 0.5 || rect.right > left + el.clientWidth + 0.5) {
              return false
            }
          }
        }
        return true
      }
      /** Whether the page or anything around the transcript is scrolled sideways. */
      const pageSideways = (log: Element) => {
        if (window.scrollX !== 0) {
          return true
        }
        for (let el = log.parentElement; el; el = el.parentElement) {
          if (el.scrollLeft !== 0) {
            return true
          }
        }
        return false
      }
      /** Whether the step shows its match: down, above the composer, and across. */
      const shows = (step: Step) => {
        if (Number(label()?.[1]) !== step.want) {
          return false
        }
        const highlight = (
          CSS as never as { highlights: Map<string, Iterable<Range>> }
        ).highlights.get('transcript-find-current')
        const range = highlight ? [...highlight][0] : undefined
        const log = document.querySelector('[role="log"]')
        if (!range || range.collapsed || !range.startContainer.isConnected || !log) {
          return false
        }
        const box = log.getBoundingClientRect()
        const bottom =
          log.querySelector('[data-composer-dock]')?.getBoundingClientRect().top ?? box.bottom
        const rect = range.getBoundingClientRect()
        step.down = rect.height > 0 && rect.top >= box.top && rect.bottom <= bottom
        step.page = pageSideways(log)
        return step.down && across(rect, range.startContainer.parentElement, log)
      }
      window.addEventListener(
        'keydown',
        (e) => {
          if (e.key !== 'Enter') {
            return
          }
          const [, at = '0', of = '1'] = label() ?? []
          const step: Step = { at: e.timeStamp, want: (Number(at) % Number(of)) + 1 }
          taken.push(step)
          const watch = () => {
            if (shows(step)) {
              step.shown = performance.now()
            } else if (taken.at(-1) === step) {
              requestAnimationFrame(watch)
            }
          }
          requestAnimationFrame(watch)
        },
        true,
      )
      return Number(label()?.[2] ?? 0)
    })
    for (let i = 0; i < total; i++) {
      await page.keyboard.press('Enter')
      await page.waitForFunction(
        (wait) => {
          const all = (window as never as { __m: { steps: { at: number; shown?: number }[] } }).__m
            .steps
          const step = all.at(-1)
          return !!step && (step.shown !== undefined || performance.now() - step.at > wait)
        },
        STEP_MS,
        { polling: 'raf', timeout: STEP_MS + 5000 },
      )
    }
    const taken = await page.evaluate(() => {
      const m = (window as never as { __m: Record<string, unknown> }).__m
      m['recording'] = false
      const frames = m['frames'] as number[]
      const from = m['from'] as number
      const gaps = frames.slice(1).map((t, i) => t - (frames[i] as number))
      const longtasks = (m['longtasks'] as { s: number; d: number }[]).filter((t) => t.s >= from)
      const all = m['steps'] as { at: number; shown?: number; down?: boolean; page?: boolean }[]
      const timed = m['timed'] as { at: number; d: number }[]
      return {
        steps: all.length,
        unpainted: all.filter((s) => s.shown === undefined).length,
        sideways: all.filter((s) => s.shown === undefined && s.down).length,
        pageSideways: all.filter((s) => s.page).length,
        paint: all.map((s) => timed.find((t) => Math.abs(t.at - s.at) < 1)?.d ?? 16),
        shown: all.map((s) => (s.shown ?? Number.NaN) - s.at),
        over50: gaps.filter((g) => g > 50).length,
        longTasks: longtasks.length,
        longTaskMs: longtasks.reduce((sum, t) => sum + t.d, 0),
      }
    })
    console.error(
      `  ${profile} steps ${query}: ${taken.unpainted} of ${taken.steps} showed no match, ${taken.sideways} of them scrolled out sideways`,
    )
    return {
      steps: taken.steps,
      unpainted: taken.unpainted,
      sideways: taken.sideways,
      pageSideways: taken.pageSideways,
      paintMedian: median(taken.paint),
      paintMax: Math.max(...taken.paint),
      paintOver50: taken.paint.filter((v) => v > 50).length,
      shownMedian: median(taken.shown),
      shownMax: Math.max(...taken.shown.filter((v) => !Number.isNaN(v))),
      over50: taken.over50,
      longTasks: taken.longTasks,
      longTaskMs: taken.longTaskMs,
    } satisfies Sample
  } finally {
    await context.close()
  }
}

/** A reply with five formulas: two inline, one on its own lines and two in a table. */
const mathReply = (n: number) =>
  [
    `The loss falls as $$L(t) = L_0 e^{-t/\\tau_${n}}$$, so after $$t = ${n + 2}\\tau$$ little remains.`,
    '',
    '$$',
    `\\frac{\\partial L}{\\partial \\theta} = \\frac{1}{${n}} \\sum_{i=1}^{n} 2 (\\hat{y}_i - y_i) x_i`,
    '$$',
    '',
    '| Step | Rate |',
    '| --- | --- |',
    `| ${n} | $$10^{-${n + 1}}$$ |`,
    `| ${n + 1} | $$10^{-${n + 2}}$$ |`,
  ].join('\n')
const FORMULAS = 5

/** Once the session is drawn, adds a reply with math, then a second a second later: from each
 *  arriving to its text on screen, and to all its formulas typeset on screen. */
async function math(browser: Browser, profile: string, url: string) {
  const { context, page } = await open(browser, profile)
  try {
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => (window as never as { __m: { drawn: number } }).__m.drawn, {
      timeout: 120_000,
      polling: 100,
    })
    await page.waitForTimeout(1500)
    const taken = await page.evaluate(
      async ({ replies, formulas }) => {
        const arrive = (id: string, text: string) =>
          new Promise<{ shown: number; typeset: number }>((done) => {
            const at = performance.now()
            let shown = Number.NaN
            const check = () => {
              const rows = document.querySelectorAll(`[data-row^="${id}"]`)
              if (Number.isNaN(shown) && rows.length) {
                requestAnimationFrame(() => {
                  shown = performance.now() - at
                })
              }
              let count = 0
              for (const row of rows) {
                count += row.querySelectorAll('.katex').length
              }
              if (count >= formulas) {
                observer.disconnect()
                requestAnimationFrame(() => done({ shown, typeset: performance.now() - at }))
              }
            }
            const observer = new MutationObserver(check)
            observer.observe(document.body, { subtree: true, childList: true, characterData: true })
            setTimeout(() => {
              observer.disconnect()
              done({ shown, typeset: Number.NaN })
            }, 30_000)
            ;(window as never as { addReply: (id: string, text: string) => void }).addReply(
              id,
              text,
            )
          })
        const first = await arrive('math-1', replies[0] as string)
        await new Promise((resolve) => setTimeout(resolve, 1000))
        const again = await arrive('math-2', replies[1] as string)
        return { first, again }
      },
      { replies: [mathReply(1), mathReply(2)], formulas: FORMULAS },
    )
    return {
      firstShownMs: taken.first.shown,
      firstTypesetMs: taken.first.typeset,
      againShownMs: taken.again.shown,
      againTypesetMs: taken.again.typeset,
    } satisfies Sample
  } finally {
    await context.close()
  }
}

/** The page's own files as it loaded them, by kind, in KB as served gzipped and as brotli. */
async function loaded(page: import('playwright-core').Page, dir: string, since = 0) {
  const names = await page.evaluate(
    (from) => [
      ...(from === 0 ? [location.href] : []),
      ...performance
        .getEntriesByType('resource')
        .filter((e) => e.startTime >= from)
        .map((e) => e.name),
    ],
    since,
  )
  const sums: Record<string, number> = {}
  for (const name of new Set(names)) {
    const path = new URL(name).pathname
    const file = join(dir, path === '/' ? 'index.html' : path)
    if (!existsSync(file)) {
      continue
    }
    const data = readFileSync(file)
    const kind = extname(file).slice(1)
    if (kind === 'woff2') {
      sums['fontKB'] = (sums['fontKB'] ?? 0) + data.length / 1024
      continue
    }
    sums[`${kind}GzipKB`] =
      (sums[`${kind}GzipKB`] ?? 0) + gzipSync(data, { level: 9 }).length / 1024
    sums[`${kind}BrotliKB`] =
      (sums[`${kind}BrotliKB`] ?? 0) + brotliCompressSync(data).length / 1024
    sums[`${kind}Files`] = (sums[`${kind}Files`] ?? 0) + 1
  }
  return sums
}

/** What the page loads to draw the session, and what a reply with math loads after it. */
async function bytes(browser: Browser, profile: string, url: string, dir: string) {
  const { context, page } = await open(browser, profile)
  try {
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => (window as never as { __m: { drawn: number } }).__m.drawn, {
      timeout: 120_000,
      polling: 100,
    })
    await page.waitForTimeout(1500)
    const session = await loaded(page, dir)
    const since = await page.evaluate(() => performance.now())
    await page.evaluate(
      (text) =>
        (window as never as { addReply: (id: string, text: string) => void }).addReply(
          'math-1',
          text,
        ),
      mathReply(1),
    )
    await page.waitForFunction(
      (formulas) => document.querySelectorAll('[data-row^="math-1"] .katex').length >= formulas,
      FORMULAS,
      { timeout: 60_000, polling: 100 },
    )
    await page.waitForTimeout(1500)
    const math = await loaded(page, dir, since)
    const sample: Sample = {}
    for (const [key, value] of Object.entries(session)) {
      sample[`session ${key}`] = value
    }
    for (const [key, value] of Object.entries(math)) {
      sample[`math ${key}`] = value
    }
    return sample
  } finally {
    await context.close()
  }
}

function median(values: number[]): number {
  const sorted = values.filter((v) => !Number.isNaN(v)).sort((a, b) => a - b)
  if (sorted.length === 0) {
    return Number.NaN
  }
  const mid = sorted.length >> 1
  return sorted.length % 2
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    rounds: { type: 'string', default: '5' },
    flows: { type: 'string', default: 'load,find' },
    profiles: { type: 'string', default: 'phone,desktop' },
    profile: { type: 'boolean', default: false },
    count: { type: 'boolean', default: false },
    wide: { type: 'boolean', default: false },
    json: { type: 'string' },
  },
})
const builds = positionals.map((arg) => {
  const [name = '', dir = ''] = arg.split('=')
  return { name, dir: resolve(dir) }
})
if (builds.length === 0) {
  throw new Error('usage: node bench/chat/run.ts <name>=<built dir>...')
}
const executablePath =
  process.env['CHROME'] ??
  ['/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(
    existsSync,
  )
const browser = await chromium.launch({
  ...(executablePath && { executablePath }),
  args: ['--headless=new'],
})
const served = await Promise.all(
  builds.map(async (build) => {
    const { server, url } = await serve(build.dir)
    return { ...build, server, url: values.wide ? `${url}?wide` : url }
  }),
)
const flows = (values.flows ?? '').split(',').filter(Boolean)
const profiles = (values.profiles ?? '').split(',').filter(Boolean)
const FINDS = [{ name: 'find', query: 'cursor', key: 'Enter' }]
const results: Record<string, Record<string, Record<string, Sample[]>>> = {}
const keep = (flow: string, profile: string, build: string, sample: Sample) => {
  results[flow] ??= {}
  const byProfile = results[flow]
  byProfile[profile] ??= {}
  const byBuild = byProfile[profile]
  byBuild[build] ??= []
  byBuild[build].push(sample)
  console.error(`${flow} ${profile} ${build}: ${JSON.stringify(sample)}`)
}
const loads: number[][] = [loadavg()]
const rounds = values.count ? 1 : Number(values.rounds)
for (let round = 0; round < rounds; round++) {
  const order = round % 2 ? [...served].reverse() : served
  console.error(
    `round ${round + 1}, load ${loadavg()
      .map((l) => l.toFixed(2))
      .join(' ')}`,
  )
  for (const profile of profiles) {
    for (const { name, url, dir } of order) {
      if (values.count) {
        keep('count', profile, name, await count(browser, profile, url))
        continue
      }
      if (flows.includes('load')) {
        keep('load', profile, name, await load(browser, profile, url, values.profile ?? false))
      }
      if (flows.includes('find')) {
        for (const f of FINDS) {
          keep(
            f.name,
            profile,
            name,
            await find(browser, profile, url, f.query, f.key, values.profile ?? false),
          )
        }
      }
      if (flows.includes('steps')) {
        keep('steps', profile, name, await steps(browser, profile, url, 'cursor'))
      }
      if (flows.includes('math')) {
        keep('math', profile, name, await math(browser, profile, url))
      }
      if (flows.includes('bytes')) {
        keep('bytes', profile, name, await bytes(browser, profile, url, dir))
      }
    }
  }
}
loads.push(loadavg())
await browser.close()
for (const { server } of served) {
  server.close()
}

const fmt = (v: number) => (Number.isInteger(v) || Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1))
const lines: string[] = [
  `load ${loads[0]?.map((l) => l.toFixed(2)).join(' ')} → ${loads[1]?.map((l) => l.toFixed(2)).join(' ')}`,
]
for (const [flow, byProfile] of Object.entries(results)) {
  for (const [profile, byBuild] of Object.entries(byProfile)) {
    const names = Object.keys(byBuild)
    lines.push(
      '',
      `### ${flow}, ${profile}`,
      '',
      `| | ${names.join(' | ')} |`,
      `|---|${names.map(() => '--:').join('|')}|`,
    )
    // A build can measure what another doesn't load at all.
    const metrics = [...new Set(names.flatMap((name) => Object.keys(byBuild[name]?.[0] ?? {})))]
    for (const metric of metrics) {
      const cells = names.map((name) => {
        const vs = (byBuild[name] ?? []).flatMap((s) => (metric in s ? [s[metric] as number] : []))
        return vs.length
          ? `${fmt(median(vs))} [${fmt(Math.min(...vs))}–${fmt(Math.max(...vs))}]`
          : '–'
      })
      lines.push(`| ${metric} | ${cells.join(' | ')} |`)
    }
  }
}
console.log(lines.join('\n'))
if (values.json) {
  writeFileSync(values.json, JSON.stringify({ loads, results }, null, 2))
}
