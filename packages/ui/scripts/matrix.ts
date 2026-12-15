import { writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { signIn } from './auth'
import type { SavedState } from './auth'
import { BASE_ISO, CHROME, GEMINI, LONG, TIMEZONE } from './ids'
import { matrixViewports } from './matrix-sizes'
import type { Viewport } from './matrix-sizes'
import { flag } from './shots/args'
import { allScreens } from './shots/screens'
import { makeShot } from './shots/session'
import type { Screen, Shot, Target } from './shots/session'

interface Finding {
  screen: string
  snap: string
  start: string
  viewport: string
  offenders: string[]
}

const base = flag(process.argv, 'base')
const home = flag(process.argv, 'home')
const out = flag(process.argv, 'out')
if (base === undefined || home === undefined || out === undefined)
  throw new Error('usage: matrix.ts --base <url> --home <hub home> --out <file> [--control <url>] [--only a,b]')
const hub: string = base
const control = flag(process.argv, 'control') ?? 'http://127.0.0.1:17789'
const only = (flag(process.argv, 'only') ?? '').split(',').filter((item) => item !== '')
const PINNED = [LONG, GEMINI]
const findings: Finding[] = []
let measured = 0

function probe(): string[] {
  const root = document.querySelector('[data-testid=scherff-app]') ?? document.body
  const bad: string[] = []
  const label = (el: Element): string => {
    const id = el.closest('[data-testid]')?.getAttribute('data-testid') ?? ''
    const own = el.getAttribute('data-testid')
    return `${el.tagName.toLowerCase()}${own === null ? '' : `[${own}]`}${own === null && id !== '' ? ` in [${id}]` : ''} "${el.textContent.trim().slice(0, 24)}"`
  }
  const scroller = (el: Element | null): boolean => {
    for (let node = el; node !== null && node !== root.parentElement; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') return true
    }
    return false
  }
  const screen = (el: Element, rect: DOMRect): string | undefined =>
    rect.right > window.innerWidth + 1 || rect.left < -1
      ? `${label(el)} leaves the screen (${String(Math.round(rect.left))}..${String(Math.round(rect.right))})`
      : undefined
  const inside = (el: Element, rect: DOMRect, parent: Element): string | undefined => {
    const own = getComputedStyle(el)
    if (parseFloat(own.marginLeft) < 0 || parseFloat(own.marginRight) < 0) return undefined
    const box = parent.getBoundingClientRect()
    if (rect.width > box.width + 1) return `${label(el)} is ${String(Math.round(rect.width))} px in a ${String(Math.round(box.width))} px container`
    if (rect.right > box.right + 1 && getComputedStyle(parent).overflowX !== 'visible')
      return `${label(el)} is cut at the right by ${String(Math.round(rect.right - box.right))} px`
    return undefined
  }
  const hidden = (el: Element, rect: DOMRect): boolean => {
    const style = getComputedStyle(el)
    return style.display === 'none' || style.visibility === 'hidden' || el.closest('[aria-hidden=true]') !== null || rect.width === 0 || rect.height === 0
  }
  const found = (el: Element): string | undefined => {
    const rect = el.getBoundingClientRect()
    if (hidden(el, rect) || scroller(el.parentElement)) return undefined
    const position = getComputedStyle(el).position
    if (position === 'fixed' || position === 'absolute') return screen(el, rect)
    const parent = el.parentElement
    if (parent === null || parent === document.body || ['none', 'contents'].includes(getComputedStyle(parent).display)) return undefined
    return inside(el, rect, parent)
  }
  const wide = document.documentElement.scrollWidth - window.innerWidth
  if (wide > 1) bad.push(`document scrolls sideways by ${String(wide)} px`)
  for (const el of root.querySelectorAll('*')) {
    const problem = found(el)
    if (problem !== undefined) bad.push(problem)
  }
  return bad.slice(0, 6)
}

async function measure(
  page: Page,
  screen: Screen,
  snap: string,
  start: string,
  original: { width: number; height: number },
  viewports: Viewport[],
): Promise<void> {
  for (const view of viewports) {
    await page.setViewportSize({ width: view.width, height: view.height })
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await page.waitForTimeout(120)
    const offenders = await page.evaluate(probe)
    measured += 1
    if (offenders.length > 0)
      findings.push({
        screen: `${screen.group}/${screen.name}`,
        snap,
        start,
        viewport: `${String(view.width)}x${String(view.height)} ${view.orientation} font ${String(view.font)}`,
        offenders,
      })
  }
  await page.setViewportSize(original)
  await page.waitForTimeout(150)
}

async function newContext(browser: Browser, width: number, state?: SavedState): Promise<BrowserContext> {
  const touch = width <= 480
  const context = await browser.newContext({
    viewport: { width, height: touch ? 844 : 900 },
    timezoneId: TIMEZONE,
    locale: 'en-US',
    hasTouch: touch,
    isMobile: touch,
    ...(state === undefined ? {} : { storageState: state }),
  })
  await context.addInitScript((iso) => {
    const Real = Date
    const offset = new Real(iso).getTime() - Real.now()
    class Shifted extends Real {
      constructor(...args: [] | [number | string | Date]) {
        if (args.length === 0) super(Real.now() + offset)
        else super(args[0])
      }

      static override now(): number {
        return Real.now() + offset
      }
    }
    window.Date = Shifted as DateConstructor
  }, iso)
  return context
}

const iso = BASE_ISO
const viewports = matrixViewports()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const state = await signIn(browser, { login: undefined, home })
const target: Target = { out: '/dev/null', suffix: '', zoom: 1, taken: [] }

async function run(screen: Screen, start: number): Promise<void> {
  const context = await newContext(browser, start, screen.anonymous === true ? undefined : state)
  context.setDefaultTimeout(10_000)
  await context.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const still = document.createElement('style')
      still.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}'
      document.head.append(still)
    })
  })
  const page = await context.newPage()
  const original = { width: start, height: start <= 480 ? 844 : 900 }
  const shot: Shot = makeShot(page, context, hub, control, start, start <= 720, target, screen.group)
  shot.snap = async (name) => {
    await measure(page, screen, name, String(start), original, viewports)
  }
  try {
    await screen.run(shot)
  } catch (error) {
    console.error(`FAILED ${screen.group}/${screen.name} at ${String(start)}: ${String(error)}`)
    process.exitCode = 1
  } finally {
    await shot.prefs({ liveOnly: false, sidebarWidth: null, locale: 'en', pinned: PINNED }).catch(() => undefined)
    await context.close()
    await shot.post('reset')
  }
}

for (const screen of allScreens()) {
  if (only.length > 0 && !only.some((item) => `${screen.group}/${screen.name}`.startsWith(item))) continue
  const starts = screen.desktopOnly === true ? [1440] : screen.narrowOnly === true ? [390] : [390, 1440]
  for (const start of starts) await run(screen, start)
}
await browser.close()
writeFileSync(out, JSON.stringify({ measured, findings }, null, 1))
const groups = new Map<string, number>()
for (const item of findings) groups.set(`${item.screen} ${item.snap}`, (groups.get(`${item.screen} ${item.snap}`) ?? 0) + 1)
for (const [key, count] of groups) console.log(`${String(count).padStart(4)}  ${key}`)
console.log(`${String(measured)} measurements, ${String(findings.length)} with an overflow`)
