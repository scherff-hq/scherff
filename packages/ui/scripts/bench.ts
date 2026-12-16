import { readFileSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import type { Page } from 'playwright-core'
import { signIn } from './auth'
import { flag } from './shots/args'
import { CHROME, LONG } from './ids'
import { NEW_PANEL, OLD_PANEL, installFrames, openLong, scrollLong, listScroll, stream, typeLatency } from './bench/measures'
import type { Measure } from './bench/measures'

interface Result {
  measuredAt: string
  base: string
  browser: string
  viewport: { width: number; height: number }
  runs: number
  metrics: Record<string, Measure>
}

const RUNS = 5

const compareAt = process.argv.indexOf('--compare')
if (compareAt !== -1) {
  const [oldFile, newFile] = process.argv.slice(compareAt + 1)
  if (oldFile === undefined || newFile === undefined) throw new Error('usage: bench.ts --compare <old.json> <new.json>')
  const older = JSON.parse(readFileSync(oldFile, 'utf8')) as Result
  const newer = JSON.parse(readFileSync(newFile, 'utf8')) as Result
  let worse = 0
  for (const [name, before] of Object.entries(older.metrics)) {
    const after = newer.metrics[name]
    if (after === undefined) throw new Error(`missing in new: ${name}`)
    const delta = after.median - before.median
    if (delta > 0) worse++
    console.log(
      `${name.padEnd(12)} old ${before.median.toFixed(1)} new ${after.median.toFixed(1)} ${delta > 0 ? '+' : ''}${delta.toFixed(1)} ${before.unit}${delta > 0 ? '  WORSE' : ''}`,
    )
  }
  process.exit(worse === 0 ? 0 : 1)
}
const base = (flag(process.argv, 'base') ?? '').replace(/\/$/, '')
const out = flag(process.argv, 'out')
const control = flag(process.argv, 'control') ?? 'http://127.0.0.1:17789'
if (base === '' || out === undefined) throw new Error('usage: bench.ts --base <url> --out <file> [--control <url>] [--login <link> | --home <dir>]')

const sel = base.endsWith('/next') ? NEW_PANEL : OLD_PANEL
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const state = await signIn(browser, { login: flag(process.argv, 'login'), home: flag(process.argv, 'home') })

async function fresh(): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: state, locale: 'en-US' })
  const page = await context.newPage()
  await page.goto(base)
  await page.waitForSelector(sel.ready)
  await installFrames(page)
  return page
}

const metrics: Record<string, Measure> = {}
const open: number[] = []
for (let i = 0; i < RUNS; i++) {
  const page = await fresh()
  open.push(await openLong(page, LONG, sel))
  await page.context().close()
}
metrics.openLong = { unit: 'ms', median: median(open), samples: open }

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

const scrolls: number[] = []
const streams: number[] = []
const lists: number[] = []
const typing: number[] = []
for (let i = 0; i < RUNS; i++) {
  let page = await fresh()
  scrolls.push(await scrollLong(page, LONG, sel))
  await page.context().close()
  page = await fresh()
  streams.push(await stream(page, LONG, control, sel))
  await page.context().close()
  page = await fresh()
  lists.push(await listScroll(page, sel))
  await page.context().close()
  page = await fresh()
  typing.push(await typeLatency(page, LONG, sel))
  await page.context().close()
}
metrics.scrollLong = { unit: 'ms frame p95', median: median(scrolls), samples: scrolls }
metrics.stream = { unit: 'ms frame p95', median: median(streams), samples: streams }
metrics.listScroll = { unit: 'ms frame p95', median: median(lists), samples: lists }
metrics.typeLatency = { unit: 'ms p95', median: median(typing), samples: typing }

const result: Result = { measuredAt: new Date().toISOString(), base, browser: browser.version(), viewport: { width: 1440, height: 900 }, runs: RUNS, metrics }
writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`)
await browser.close()
console.log(JSON.stringify(Object.fromEntries(Object.entries(metrics).map(([name, item]) => [name, item.median]))))
