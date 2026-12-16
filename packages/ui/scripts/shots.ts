import { chromium } from 'playwright-core'
import type { Browser, BrowserContext } from 'playwright-core'
import { signIn } from './auth'
import type { SavedState } from './auth'
import { BASE_ISO, CHROME, GEMINI, LONG, SIZES, TIMEZONE } from './ids'
import { parseShotArgs } from './shots/args'
import type { ShotArgs } from './shots/args'
import { allScreens } from './shots/screens'
import { makeShot } from './shots/session'
import type { Screen, Shot, Target } from './shots/session'

const PHONE_MAX = 480
const LAYOUT_NARROW = 720
const PINNED = [LONG, GEMINI]

function viewportOf(args: ShotArgs, width: number): { width: number; height: number } {
  const size = SIZES[width] ?? { width, height: 800 }
  const turned = args.landscape && width <= PHONE_MAX ? { width: size.height, height: size.width } : size
  return { width: Math.round(turned.width / args.font), height: Math.round(turned.height / args.font) }
}

async function newContext(browser: Browser, args: ShotArgs, width: number, state?: SavedState): Promise<BrowserContext> {
  const narrow = width <= PHONE_MAX
  const context = await browser.newContext({
    viewport: viewportOf(args, width),
    deviceScaleFactor: args.font,
    timezoneId: TIMEZONE,
    locale: 'en-US',
    hasTouch: narrow,
    isMobile: narrow,
    ...(state === undefined ? {} : { storageState: state }),
  })
  await context.addInitScript((base) => {
    const Real = Date
    const offset = new Real(base).getTime() - Real.now()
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
  }, BASE_ISO)
  return context
}

async function runScreen(browser: Browser, args: ShotArgs, state: SavedState, screen: Screen, width: number, target: Target): Promise<void> {
  const context = await newContext(browser, args, width, screen.anonymous === true ? undefined : state)
  context.setDefaultTimeout(10_000)
  const page = await context.newPage()
  const shot = makeShot(page, context, args.base, args.control, width, viewportOf(args, width).width <= LAYOUT_NARROW, target, screen.group)
  try {
    await screen.run(shot)
  } catch (error) {
    console.error(`FAILED ${screen.group}/${screen.name} at ${String(width)}: ${String(error)}`)
    process.exitCode = 1
  } finally {
    await restore(shot, screen)
    await context.close()
    await shot.post('reset')
  }
}

async function restore(shot: Shot, screen: Screen): Promise<void> {
  if (screen.anonymous === true) return
  try {
    await shot.prefs({ liveOnly: false, sidebarWidth: null, locale: 'en', pinned: PINNED })
  } catch {
    return
  }
}

function wanted(args: ShotArgs, screen: Screen, width: number): boolean {
  const id = `${screen.group}/${screen.name}`
  if (args.only.length > 0 && !args.only.some((item) => id.startsWith(item))) return false
  const phone = viewportOf(args, width).width <= 720
  if (screen.desktopOnly === true && phone) return false
  return !(screen.narrowOnly === true && !phone)
}

const args = parseShotArgs(process.argv.slice(2))
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const state = await signIn(browser, args)
const target: Target = { out: args.out, suffix: `${args.landscape ? '-l' : ''}${args.font === 1 ? '' : `-f${String(args.font)}`}`, zoom: args.font, taken: [] }
for (const width of args.widths) {
  for (const screen of allScreens()) if (wanted(args, screen, width)) await runScreen(browser, args, state, screen, width, target)
}
await browser.close()
console.log(`${String(target.taken.length)} screenshots written to ${args.out}`)
