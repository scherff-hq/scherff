import { WEB } from '../ids'
import { holdRoute, openChat } from './helpers'
import type { Screen, Shot } from './session'

const ids = (s: Shot) =>
  s.next
    ? {
        open: '[data-testid=head-terminal]',
        overlay: '[data-testid=term-view]',
        live: '[data-testid=term-state][data-phase=live]',
        ended: '[data-testid=term-state][data-phase=ended]',
        view: '[data-testid=term-view-only]',
      }
    : { open: '.hterm', overlay: '#term:not([hidden])', live: '#termstate.live', ended: '#termstate:not(.live)', view: '#termview:not([hidden])' }

async function open(s: Shot): Promise<void> {
  await openChat(s, WEB)
  await s.page.locator(ids(s).open).click()
}

export const termScreens: Screen[] = [
  {
    group: 'term',
    name: 'connecting',
    async run(s) {
      await openChat(s, WEB)
      const release = await holdRoute(s, '**/api/term/open')
      await s.page.locator(ids(s).open).click()
      await s.page.waitForSelector(ids(s).overlay)
      await s.snap('connecting')
      release()
    },
  },
  {
    group: 'term',
    name: 'live',
    async run(s) {
      await open(s)
      await s.page.waitForSelector(ids(s).live)
      await s.page.waitForSelector('.xterm-rows')
      await s.snap('live')
    },
  },
  {
    group: 'term',
    name: 'view-only',
    async run(s) {
      await s.post('term-readonly?on=1')
      await open(s)
      await s.page.waitForSelector(ids(s).view)
      await s.snap('view-only')
      await s.post('term-readonly?on=0')
    },
  },
  {
    group: 'term',
    name: 'ended',
    async run(s) {
      await open(s)
      await s.page.waitForSelector(ids(s).live)
      await s.post('term-end')
      await s.page.waitForSelector(ids(s).ended)
      await s.snap('ended')
    },
  },
]
