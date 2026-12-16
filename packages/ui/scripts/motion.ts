import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { signIn } from './auth'
import { CHROME } from './ids'
import { SIDES } from './motion/sides'
import { flag } from './shots/args'

interface Sample {
  kind: string
  name: string
  duration: unknown
  delay: unknown
  iterations: unknown
  easing: unknown
  fill: unknown
  frames: unknown
}

async function samples(page: Page, kinds: string[] = ['CSSAnimation']): Promise<Sample[]> {
  return page.evaluate(
    (wanted) =>
      document
        .getAnimations()
        .map((animation) => {
          const effect = animation.effect as KeyframeEffect
          const timing = effect.getComputedTiming()
          const kind = animation.constructor.name
          return {
            kind,
            name: kind === 'CSSTransition' ? (animation as CSSTransition).transitionProperty : (animation as CSSAnimation).animationName,
            duration: timing.duration,
            delay: timing.delay,
            iterations: timing.iterations === Infinity ? 'infinite' : timing.iterations,
            easing: effect.getTiming().easing,
            fill: timing.fill,
            frames: effect.getKeyframes().map((frame) => ({ offset: frame.offset, opacity: frame.opacity, transform: frame.transform })),
          }
        })
        .filter((sample) => wanted.includes(sample.kind)),
    kinds,
  )
}

function signature(list: Sample[]): string[] {
  return [
    ...new Set(list.map((sample) => JSON.stringify({ d: sample.duration, l: sample.delay, i: sample.iterations, e: sample.easing, f: sample.fill }))),
  ].sort()
}

type Side = (typeof SIDES)[keyof typeof SIDES]

async function bootScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/boot', async (route) => {
    await gate
    await route.continue()
  })
  await page.goto(`${base}/${cfg.path}`)
  await page.waitForSelector(cfg.skeleton)
  await page.waitForTimeout(700)
  const found = await samples(page)
  release()
  await page.waitForSelector(cfg.ready)
  return found
}

async function reconnectScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await page.routeWebSocket(/\/ws/, (ws) => {
    void ws.close()
  })
  await page.goto(`${base}/${cfg.path}`)
  await page.waitForSelector(cfg.conn)
  await page.waitForTimeout(900)
  return samples(page)
}

async function toastScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await page.route('**/api/prefs', (route) =>
    route.request().method() === 'POST' ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"bad_request"}' }) : route.continue(),
  )
  await page.goto(`${base}/${cfg.path}`)
  await page.waitForSelector(cfg.ready)
  await page.waitForTimeout(500)
  const box = await page.locator(cfg.resizer).boundingBox()
  if (box === null) throw new Error('no resizer')
  await page.mouse.move(box.x + 2, box.y + 200)
  await page.mouse.down()
  await page.mouse.move(520, box.y + 200, { steps: 6 })
  await page.mouse.up()
  await page.waitForSelector(cfg.toast)
  await page.waitForTimeout(60)
  const found = await samples(page)
  await page.waitForTimeout(1200)
  return found
}

async function folderScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await page.goto(`${base}/${cfg.path}`)
  await page.waitForSelector(cfg.ready)
  await page.waitForTimeout(600)
  await page.locator(cfg.folder).click()
  await page.waitForTimeout(50)
  const closing = await samples(page)
  await page.waitForTimeout(500)
  await page.locator(cfg.folder).click()
  await page.waitForTimeout(50)
  const opening = await samples(page)
  await page.waitForTimeout(400)
  return [...closing, ...opening]
}

async function menuScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await page.goto(`${base}/${cfg.path}`)
  await page.waitForSelector(cfg.ready)
  await page.waitForTimeout(600)
  await page
    .locator(cfg.row)
    .first()
    .evaluate((el) => {
      el.dispatchEvent(new MouseEvent('contextmenu', { clientX: 120, clientY: 160, bubbles: true, cancelable: true }))
    })
  await page.waitForSelector(cfg.menu)
  await page.waitForTimeout(40)
  const found = await samples(page)
  await page.waitForTimeout(400)
  return found
}

async function openWeb(page: Page, base: string, cfg: Side): Promise<void> {
  await page.goto(`${base}/${cfg.path}`)
  await page.waitForSelector(cfg.ready)
  await page.waitForTimeout(600)
}

async function chatOpenScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await openWeb(page, base, cfg)
  await page.locator(cfg.webRow).click()
  await page.waitForSelector(cfg.msg)
  await page.waitForTimeout(40)
  const found = await samples(page)
  await page.waitForTimeout(400)
  return found
}

async function quoteFlashScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await openWeb(page, base, cfg)
  await page.locator(cfg.webRow).click()
  await page.waitForSelector(cfg.quote)
  await page.waitForTimeout(800)
  await page.locator(cfg.quote).first().click()
  await page.waitForTimeout(60)
  const found = await samples(page)
  await page.waitForTimeout(1400)
  return found
}

async function pulseScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await openWeb(page, base, cfg)
  await page.locator(cfg.webRow).click()
  await page.waitForSelector(cfg.msg)
  await page.waitForTimeout(800)
  await page.evaluate(
    ([sel, reverse]) => {
      const nodes = [...document.querySelectorAll(sel)]
      if (reverse) nodes.reverse()
      nodes[7]?.scrollIntoView({ block: 'start' })
    },
    [cfg.msg, cfg.reverse] as const,
  )
  await page.waitForTimeout(400)
  return samples(page)
}

async function openChatFor(page: Page, base: string, cfg: Side): Promise<void> {
  await openWeb(page, base, cfg)
  await page.locator(cfg.webRow).click()
  await page.waitForSelector(cfg.msg)
  await page.waitForTimeout(800)
}

async function contextRiseScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await openChatFor(page, base, cfg)
  const incoming = page.locator(cfg.incoming).first()
  await incoming.hover()
  await page.locator(cfg.reply).first().waitFor({ state: 'attached' })
  await incoming.locator(cfg.reply).click({ force: true })
  await page.waitForTimeout(40)
  const found = await samples(page)
  await page.waitForTimeout(400)
  return found
}

async function commandListScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await openChatFor(page, base, cfg)
  await page.locator(cfg.input).pressSequentially('/')
  await page.waitForSelector(cfg.cmds)
  await page.waitForTimeout(40)
  const found = await samples(page)
  await page.waitForTimeout(400)
  return found
}

async function sendDialogScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await openChatFor(page, base, cfg)
  const file = { name: 'm.txt', mimeType: 'text/plain', buffer: Buffer.from('note') }
  if (cfg.path === '') await page.locator(cfg.attach).setInputFiles(file)
  else {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator(cfg.attach).click()])
    await chooser.setFiles(file)
  }
  await page.waitForSelector(cfg.dialog)
  await page.waitForTimeout(40)
  const found = await samples(page)
  await page.waitForTimeout(400)
  return found
}

async function viewerScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await openChatFor(page, base, cfg)
  const thumbs = page.locator(cfg.thumb)
  const thumb = cfg.reverse ? thumbs.last() : thumbs.first()
  await thumb.scrollIntoViewIfNeeded()
  await thumb.click()
  await page.waitForSelector(cfg.viewer)
  await page.waitForTimeout(40)
  const found = await samples(page, ['CSSAnimation', 'Animation'])
  await page.waitForTimeout(400)
  await page.locator(cfg.image).dblclick()
  await page.waitForTimeout(100)
  return found
}

async function terminalScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await openChatFor(page, base, cfg)
  await page.locator(cfg.termOpen).click()
  await page.waitForSelector(cfg.term)
  await page.waitForTimeout(40)
  const found = await samples(page)
  await page.waitForTimeout(600)
  return found
}

async function terminalKeyScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await openChatFor(page, base, cfg)
  await page.locator(cfg.termOpen).click()
  await page.waitForSelector(cfg.term)
  await page.waitForTimeout(900)
  const key = page.locator(cfg.termKey)
  const box = await key.boundingBox()
  if (box === null) throw new Error('no key')
  await page.mouse.move(box.x + 6, box.y + 6)
  await page.mouse.down()
  await page.waitForTimeout(40)
  const found = await samples(page, ['CSSTransition'])
  await page.mouse.up()
  await page.waitForTimeout(300)
  return found
}

async function santralScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await openWeb(page, base, cfg)
  await page.locator(cfg.ctlOpen).click({ force: true })
  await page.waitForSelector(cfg.santral)
  await page.waitForTimeout(40)
  const found = await samples(page)
  await page.waitForTimeout(600)
  return found
}

async function santralButtonScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await openWeb(page, base, cfg)
  await page.locator(cfg.ctlOpen).click({ force: true })
  await page.waitForSelector(cfg.santral)
  await page.waitForTimeout(900)
  const box = await page.locator(cfg.ctlNew).boundingBox()
  if (box === null) throw new Error('no button')
  await page.mouse.move(box.x + 6, box.y + 6)
  await page.mouse.down()
  await page.waitForTimeout(40)
  const found = await samples(page, ['CSSTransition'])
  await page.mouse.up()
  await page.waitForTimeout(300)
  return found
}

async function settingButtonScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await openWeb(page, base, cfg)
  await page.locator(cfg.ctlOpen).click({ force: true })
  await page.waitForSelector(cfg.santral)
  await page.waitForTimeout(900)
  await page.locator(cfg.setting).scrollIntoViewIfNeeded()
  const box = await page.locator(cfg.setting).boundingBox()
  if (box === null) throw new Error('no button')
  await page.mouse.move(box.x + 6, box.y + 6)
  await page.mouse.down()
  await page.waitForTimeout(40)
  const found = await samples(page, ['CSSTransition'])
  await page.mouse.move(box.x - 40, box.y - 40)
  await page.mouse.up()
  await page.waitForTimeout(300)
  return found
}

async function newDialogScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await openWeb(page, base, cfg)
  await page.locator(cfg.ctlOpen).click({ force: true })
  await page.waitForSelector(cfg.santral)
  await page.waitForTimeout(900)
  await page.locator(cfg.ctlNew).click()
  await page.waitForSelector(cfg.newses)
  await page.waitForTimeout(40)
  const found = await samples(page)
  await page.waitForTimeout(600)
  return found
}

async function dropOverlayScenario(page: Page, base: string, cfg: Side): Promise<Sample[]> {
  await openChatFor(page, base, cfg)
  await page.evaluate((selector) => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(['x'], 'x.txt'))
    document.querySelector(selector)?.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: transfer }))
  }, cfg.pane)
  await page.waitForSelector(cfg.drop)
  await page.waitForTimeout(40)
  const found = await samples(page)
  await page.waitForTimeout(400)
  return found
}

async function startFrames(context: BrowserContext, page: Page): Promise<() => Promise<{ at: number; data: string }[]>> {
  const cdp = await context.newCDPSession(page)
  const frames: { at: number; data: string }[] = []
  cdp.on('Page.screencastFrame', (frame) => {
    frames.push({ at: frame.metadata.timestamp ?? 0, data: frame.data })
    cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => undefined)
  })
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 35, maxWidth: 720, maxHeight: 450, everyNthFrame: 1 })
  return async () => {
    await cdp.send('Page.stopScreencast')
    return frames
  }
}

function saveFrames(dir: string, frames: { at: number; data: string }[]): void {
  mkdirSync(dir, { recursive: true })
  const first = frames[0]?.at ?? 0
  frames.forEach((frame, index) => {
    writeFileSync(join(dir, `${String(index).padStart(3, '0')}.jpg`), Buffer.from(frame.data, 'base64'))
  })
  writeFileSync(join(dir, 'times.json'), JSON.stringify(frames.map((frame) => Math.round((frame.at - first) * 1000))))
}

const SCENARIOS = {
  boot: bootScenario,
  reconnect: reconnectScenario,
  toast: toastScenario,
  folder: folderScenario,
  menu: menuScenario,
  chatopen: chatOpenScenario,
  quoteflash: quoteFlashScenario,
  pulse: pulseScenario,
  contextrise: contextRiseScenario,
  commandlist: commandListScenario,
  senddialog: sendDialogScenario,
  dropoverlay: dropOverlayScenario,
  terminal: terminalScenario,
  terminalkey: terminalKeyScenario,
  santral: santralScenario,
  santralbutton: santralButtonScenario,
  newdialog: newDialogScenario,
  setting: settingButtonScenario,
  viewer: viewerScenario,
  viewerreduced: viewerScenario,
}

async function scenario(
  browser: Browser,
  state: Awaited<ReturnType<typeof signIn>>,
  base: string,
  side: keyof typeof SIDES,
  name: keyof typeof SCENARIOS,
  dir: string,
): Promise<Sample[]> {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    storageState: state,
    reducedMotion: name === 'viewerreduced' ? 'reduce' : 'no-preference',
  })
  const page = await context.newPage()
  const stop = await startFrames(context, page)
  const found = await SCENARIOS[name](page, base, SIDES[side])
  saveFrames(dir, await stop())
  await context.close()
  return found
}

const argv = process.argv.slice(2)
const base = (flag(argv, 'base') ?? '').replace(/\/$/, '')
const out = flag(argv, 'out') ?? ''
if (base === '' || out === '') throw new Error('usage: motion.ts --base <hub url> --out <dir> (--login <link> | --home <dir>)')
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const state = await signIn(browser, { login: flag(argv, 'login'), home: flag(argv, 'home') })
const report: Record<string, { old: string[]; next: string[]; same: boolean }> = {}
const names = (flag(argv, 'scenarios') ?? 'boot,reconnect,toast').split(',') as (keyof typeof SCENARIOS)[]
for (const name of names) {
  const old = signature(await scenario(browser, state, base, 'old', name, join(out, 'frames', `old-${name}`)))
  const next = signature(await scenario(browser, state, base, 'next', name, join(out, 'frames', `new-${name}`)))
  report[name] = { old, next, same: JSON.stringify(old) === JSON.stringify(next) }
}
writeFileSync(join(out, `${flag(argv, 'task') ?? '3'}-motion.json`), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
await browser.close()
