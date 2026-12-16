import { chromium } from 'playwright-core'
import { signIn } from './auth'
import { CHROME } from './ids'

const home = process.argv[2] ?? ''
const widths = (process.argv[3] ?? '390').split(',').map(Number)
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const state = await signIn(browser, { login: undefined, home })
for (const width of widths) {
  for (const base of ['http://127.0.0.1:17788/', 'http://127.0.0.1:17788/next/']) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, storageState: state })
    const page = await context.newPage()
    await page.goto(base)
    await page.waitForTimeout(1500)
    const next = base.endsWith('next/')
    const result = await page.evaluate((isNext) => {
      const rects = (selector: string) =>
        [...document.querySelectorAll(selector)].slice(0, 4).map((el) => {
          const r = el.getBoundingClientRect()
          return [Math.round(r.x * 10) / 10, Math.round(r.y * 10) / 10, Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10]
        })
      const q = isNext
        ? {
            row: '[data-testid^=row-] > div',
            folder: '[data-testid^=folder-] > div',
            head: '[data-testid=lhead]',
            search: '[data-testid=search]',
            live: '[data-testid=livesw]',
            sect: '[data-testid=sect-pinned],[data-testid=sect-ungrouped]',
            avatar: '[data-testid=avatar]',
            flive: '[data-testid=flive]',
            badge: '[data-testid=badge]',
          }
        : {
            row: '.trow',
            folder: '.frow',
            head: '.lhead',
            search: '.lhead input',
            live: '#livesw',
            sect: '.sect',
            avatar: '.av',
            flive: '.flive',
            badge: '.badge',
          }
      return Object.fromEntries(Object.entries(q).map(([k, v]) => [k, rects(v)]))
    }, next)
    console.log(width, next ? 'NEW' : 'OLD', JSON.stringify(result))
    await context.close()
  }
}
await browser.close()
