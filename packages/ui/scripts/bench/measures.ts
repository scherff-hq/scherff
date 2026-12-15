import type { Page } from 'playwright-core'

export interface Measure {
  unit: string
  median: number
  samples: number[]
}

export interface Selectors {
  ready: string
  row: (id: string) => string
  message: string
  input: string
  scroller: { x: number; y: number }
  list: { x: number; y: number }
}

export const OLD_PANEL: Selectors = {
  ready: '#tree .trow',
  row: (id) => `.trow[data-id="${id}"]`,
  message: '#msgs .msg',
  input: '.crow textarea',
  scroller: { x: 700, y: 450 },
  list: { x: 150, y: 450 },
}

export const NEW_PANEL: Selectors = {
  ready: '[data-testid=list-screen]',
  row: (id) => `[data-testid="row-${id}"]`,
  message: '[data-testid="message"]',
  input: '[data-testid="composer-input"]',
  scroller: { x: 700, y: 450 },
  list: { x: 150, y: 450 },
}

const LAST_MESSAGE = 'Message 1999 about'
const WHEEL_STEP = 240
const SCROLL_STEPS = 60
const TYPED = 'the quick brown fox jumps over the lazy dog while the panel keeps up'
const STREAM_SECONDS = 6
const PER_SECOND = 20

export async function installFrames(page: Page): Promise<void> {
  await page.evaluate(() => {
    const frames: number[] = []
    let last = performance.now()
    let on = false
    const tick = (now: number): void => {
      if (on) frames.push(now - last)
      last = now
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    Object.assign(window, {
      startFrames: () => {
        frames.length = 0
        on = true
      },
      stopFrames: () => {
        on = false
        const sorted = [...frames].sort((a, b) => a - b)
        return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] ?? 0
      },
    })
  })
}

async function p95(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { stopFrames: () => number }).stopFrames())
}

async function startFrames(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { startFrames: () => void }).startFrames()
  })
}

export async function openLong(page: Page, id: string, sel: Selectors): Promise<number> {
  return page.evaluate(
    ({ row, message, last }) =>
      new Promise<number>((resolve) => {
        const started = performance.now()
        const done = (): void => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              resolve(performance.now() - started)
            })
          })
        }
        const target = document.querySelector<HTMLElement>(row)
        if (target === null) {
          done()
          return
        }
        const observer = new MutationObserver(() => {
          if (Array.from(document.querySelectorAll(message)).some((node) => node.textContent.includes(last))) {
            observer.disconnect()
            done()
          }
        })
        observer.observe(document.body, { childList: true, subtree: true })
        target.click()
      }),
    { row: sel.row(id), message: sel.message, last: LAST_MESSAGE },
  )
}

async function openAndSettle(page: Page, id: string, sel: Selectors): Promise<void> {
  await openLong(page, id, sel)
  await page.waitForTimeout(800)
}

export async function scrollLong(page: Page, id: string, sel: Selectors): Promise<number> {
  await openAndSettle(page, id, sel)
  await page.mouse.move(sel.scroller.x, sel.scroller.y)
  await startFrames(page)
  for (let i = 0; i < SCROLL_STEPS; i++) {
    await page.mouse.wheel(0, -WHEEL_STEP)
    await page.waitForTimeout(16)
  }
  await page.waitForTimeout(300)
  return p95(page)
}

export async function stream(page: Page, id: string, control: string, sel: Selectors): Promise<number> {
  await openAndSettle(page, id, sel)
  await startFrames(page)
  await fetch(`${control}/stream`, { method: 'POST', body: JSON.stringify({ conversationId: id, perSecond: PER_SECOND, seconds: STREAM_SECONDS }) })
  await page.waitForTimeout(300)
  return p95(page)
}

export async function listScroll(page: Page, sel: Selectors): Promise<number> {
  await page.mouse.move(sel.list.x, sel.list.y)
  await startFrames(page)
  for (let i = 0; i < SCROLL_STEPS; i++) {
    await page.mouse.wheel(0, WHEEL_STEP)
    await page.waitForTimeout(16)
  }
  await page.waitForTimeout(300)
  return p95(page)
}

export async function typeLatency(page: Page, id: string, sel: Selectors): Promise<number> {
  await openAndSettle(page, id, sel)
  const present = await page.evaluate((input) => {
    const samples: number[] = []
    const box = document.querySelector<HTMLTextAreaElement>(input)
    if (box === null) return false
    let pressed = 0
    box.addEventListener('keydown', () => {
      pressed = performance.now()
    })
    box.addEventListener('input', () => {
      const at = pressed
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          samples.push(performance.now() - at)
        })
      })
    })
    Object.assign(window, { typed: samples })
    return true
  }, sel.input)
  if (!present) return 0
  await page.locator(sel.input).focus()
  await page.keyboard.type(TYPED, { delay: 40 })
  await page.waitForTimeout(300)
  return page.evaluate(() => {
    const sorted = [...(window as unknown as { typed: number[] }).typed].sort((a, b) => a - b)
    return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] ?? 0
  })
}
