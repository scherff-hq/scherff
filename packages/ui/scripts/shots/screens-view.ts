import { WEB } from '../ids'
import { openChat } from './helpers'
import type { Screen, Shot } from './session'

const ids = (s: Shot) =>
  s.next
    ? { thumb: '[data-testid=file-image]', viewer: '[data-testid=viewer]', image: '[data-testid=viewer-image]', oldest: true }
    : { thumb: '.b-file.img img', viewer: '#viewer', image: '#viewer img', oldest: false }

async function open(s: Shot): Promise<void> {
  await openChat(s, WEB)
  const thumbs = s.page.locator(ids(s).thumb)
  const thumb = ids(s).oldest ? thumbs.last() : thumbs.first()
  await thumb.scrollIntoViewIfNeeded()
  await thumb.click()
  await s.page.waitForSelector(ids(s).viewer)
  await s.page.waitForTimeout(500)
}

export const viewScreens: Screen[] = [
  {
    group: 'view',
    name: 'viewer',
    async run(s) {
      await open(s)
      await s.snap('viewer-first')
      await s.page.keyboard.press('ArrowRight')
      await s.snap('viewer-second')
    },
  },
  {
    group: 'view',
    name: 'viewer-zoom',
    async run(s) {
      await open(s)
      await s.page.locator(ids(s).image).dblclick()
      await s.snap('viewer-zoomed')
    },
  },
]
