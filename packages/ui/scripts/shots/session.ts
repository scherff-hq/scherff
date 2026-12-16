import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { BrowserContext, Page } from 'playwright-core'

interface Selectors {
  ready: string
  login: string
  skeleton: string
  failed: string
  toast: string
  conn: string
  resizer: string
  pairOpen: string
  pairInvalid: string
}

const OLD_SELECTORS: Selectors = {
  ready: '#tree .trow',
  login: 'form.login',
  skeleton: '.sk-list',
  failed: 'p[role=alert]',
  toast: '#toast:not([hidden])',
  conn: '#conn:not([hidden])',
  resizer: '#resizer',
  pairOpen: '.pair-open',
  pairInvalid: '.pair-invalid',
}

const NEW_SELECTORS: Selectors = {
  ready: '[data-testid=list-screen]',
  login: '[data-testid=login]',
  skeleton: '[data-testid=list-skeleton]',
  failed: '[data-testid=load-failed]',
  toast: '[data-testid=toast]',
  conn: '[data-testid=conn]',
  resizer: '[data-testid=resizer]',
  pairOpen: '.pair-open',
  pairInvalid: '.pair-invalid',
}

export interface Shot {
  next: boolean
  sel: Selectors
  page: Page
  context: BrowserContext
  base: string
  control: string
  width: number
  narrow: boolean
  open(): Promise<void>
  snap(name: string, selector?: string): Promise<void>
  post(path: string, body?: unknown): Promise<void>
  settle(): Promise<void>
  prefs(body: Record<string, unknown>): Promise<void>
}

export interface Screen {
  group: string
  name: string
  desktopOnly?: boolean
  narrowOnly?: boolean
  anonymous?: boolean
  run(shot: Shot): Promise<void>
}

export interface Target {
  out: string
  suffix: string
  zoom: number
  taken: string[]
}

const SETTLE_MS = 450

export function makeShot(
  page: Page,
  context: BrowserContext,
  base: string,
  control: string,
  width: number,
  narrow: boolean,
  target: Target,
  group: string,
): Shot {
  const next = base.endsWith('/next')
  const sel = next ? NEW_SELECTORS : OLD_SELECTORS
  return {
    next,
    sel,
    page,
    context,
    base,
    control,
    width,
    narrow,
    async open() {
      await page.goto(base)
      await page.waitForSelector(sel.ready)
    },
    async snap(name, selector) {
      const file = join(target.out, group, `${name}-${String(width)}${target.suffix}.png`)
      mkdirSync(dirname(file), { recursive: true })
      await page.waitForTimeout(SETTLE_MS)
      if (selector === undefined) await page.screenshot({ path: file })
      else await page.locator(selector).first().screenshot({ path: file })
      target.taken.push(file)
    },
    async post(path, body) {
      await fetch(`${control}/${path}`, { method: 'POST', body: JSON.stringify(body ?? {}) })
    },
    async settle() {
      await page.waitForTimeout(SETTLE_MS)
    },
    async prefs(body) {
      await page.evaluate(async (payload) => {
        await fetch('/api/prefs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
      }, body)
    },
  }
}
