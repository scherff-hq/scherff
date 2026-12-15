import { openSantral, row, santralSel } from './helpers'
import type { Screen, Shot } from './session'

async function scrollSheet(s: Shot, selector: string): Promise<void> {
  await s.page.evaluate((target) => {
    document.querySelector(target)?.scrollIntoView({ block: 'start' })
  }, selector)
  await s.page.waitForTimeout(150)
}

export const ctrlScreens: Screen[] = [
  {
    group: 'ctrl',
    name: 'santral',
    async run(s) {
      await openSantral(s)
      await s.snap('santral-top')
      await scrollSheet(s, santralSel(s).section('sessions'))
      await s.snap('santral-sessions')
      await scrollSheet(s, santralSel(s).section('settings'))
      await s.snap('santral-settings')
      await scrollSheet(s, santralSel(s).section('devices'))
      await s.snap('santral-devices')
    },
  },
  {
    group: 'ctrl',
    name: 'close-confirm',
    async run(s) {
      await openSantral(s)
      await scrollSheet(s, santralSel(s).section('sessions'))
      await s.page.locator(santralSel(s).close).first().click()
      await s.snap('close-confirm')
    },
  },
  {
    group: 'ctrl',
    name: 'devices-pairing',
    async run(s) {
      await openSantral(s)
      await scrollSheet(s, santralSel(s).section('devices'))
      const phone = await s.page.evaluate(() => matchMedia('(pointer: coarse) and (max-width: 760px)').matches)
      if (phone) {
        await s.snap('devices-connect-this-phone')
        return
      }
      await s.page.locator(santralSel(s).connect).click()
      await s.page.waitForSelector(santralSel(s).pairing)
      await s.snap('devices-pairing')
    },
  },
  {
    group: 'ctrl',
    name: 'santral-over-chat',
    desktopOnly: true,
    async run(s) {
      await s.open()
      await row(s, '01J00000000000000000000002').click()
      await s.page.waitForSelector(s.next ? '[data-testid=message]' : '#msgs .msg')
      await s.page.locator(santralSel(s).open).click({ force: true })
      await s.page.waitForSelector(santralSel(s).ready)
      await s.snap('santral-over-chat')
    },
  },
]
