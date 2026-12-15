import { chromium } from 'playwright-core'
import type { Page } from 'playwright-core'
import { signIn } from '../auth'
import { flag } from '../shots/args'
import { CHROME, LONG } from '../ids'
import { NEW_PANEL, OLD_PANEL } from './measures'
import type { Selectors } from './measures'

const rounds = Number(flag(process.argv, 'rounds') ?? '6')
const per = Number(flag(process.argv, 'per') ?? '4')
const root = (flag(process.argv, 'base') ?? '').replace(/\/$/, '')
if (root === '') throw new Error('usage: interleave.ts --base <hub url> --login <link> [--rounds n] [--per n]')

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const state = await signIn(browser, { login: flag(process.argv, 'login'), home: flag(process.argv, 'home') })

interface Sample {
  first: number
  open: number
  request: number
}

async function measure(base: string, sel: Selectors): Promise<Sample> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: state, locale: 'en-US' })
  const page: Page = await context.newPage()
  await page.goto(base)
  await page.waitForSelector(sel.ready)
  await page.waitForTimeout(500)
  const result = await page.evaluate(
    ({ row, message, last }) =>
      new Promise<{ first: number; open: number }>((resolve) => {
        const started = performance.now()
        let first = 0
        const target = document.querySelector<HTMLElement>(row)
        if (target === null) throw new Error('row')
        const observer = new MutationObserver(() => {
          if (Array.from(document.querySelectorAll(message)).some((node) => node.textContent.includes(last))) {
            first = performance.now() - started
            observer.disconnect()
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                resolve({ first, open: performance.now() - started })
              })
            })
          }
        })
        observer.observe(document.body, { childList: true, subtree: true })
        target.click()
      }),
    { row: sel.row(LONG), message: sel.message, last: 'Message 1999 about' },
  )
  await context.close()
  return { ...result, request: 0 }
}

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0
const old: Sample[] = []
const next: Sample[] = []
for (let round = 0; round < rounds; round++) {
  const batch: Sample[][] = [[], []]
  for (let i = 0; i < per; i++) {
    batch[0]?.push(await measure(root, OLD_PANEL))
    batch[1]?.push(await measure(`${root}/next`, NEW_PANEL))
  }
  old.push(...(batch[0] ?? []))
  next.push(...(batch[1] ?? []))
  const line = (name: string, items: Sample[]): string =>
    `${name} open ${median(items.map((s) => s.open)).toFixed(0)} first ${median(items.map((s) => s.first)).toFixed(0)}`
  console.log(`round ${String(round + 1)}: ${line('old', batch[0] ?? [])} | ${line('new', batch[1] ?? [])}`)
}
const summary = (items: Sample[]): string =>
  `open median ${median(items.map((s) => s.open)).toFixed(1)} min ${Math.min(...items.map((s) => s.open)).toFixed(0)}, first median ${median(items.map((s) => s.first)).toFixed(1)} min ${Math.min(...items.map((s) => s.first)).toFixed(0)}`
console.log(`OLD ${summary(old)}`)
console.log(`NEW ${summary(next)}`)
await browser.close()
