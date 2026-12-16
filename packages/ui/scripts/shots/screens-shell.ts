import { dragMid, holdRoute } from './helpers'
import type { Screen } from './session'

const CODE = 'A'.repeat(43)

export const shellScreens: Screen[] = [
  {
    group: 'shell',
    name: 'login-page',
    anonymous: true,
    async run(s) {
      await s.page.goto(s.base)
      await s.page.waitForSelector('form')
      await s.snap('login-page')
    },
  },
  {
    group: 'shell',
    name: 'login-shell',
    async run(s) {
      await s.page.route('**/api/boot', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: '{"code":"unauthorized"}' }))
      await s.page.goto(s.base)
      await s.page.waitForSelector(s.sel.login)
      await s.snap('login-shell')
    },
  },
  {
    group: 'shell',
    name: 'boot-skeleton',
    async run(s) {
      const release = await holdRoute(s, '**/api/boot')
      await s.page.goto(s.base)
      await s.page.waitForSelector(s.sel.skeleton)
      await s.snap('boot-skeleton')
      release()
    },
  },
  {
    group: 'shell',
    name: 'load-failed',
    async run(s) {
      await s.page.route('**/api/boot', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"bad_request"}' }))
      await s.page.goto(s.base)
      await s.page.waitForSelector(s.sel.failed)
      await s.snap('load-failed')
    },
  },
  {
    group: 'shell',
    name: 'home',
    async run(s) {
      await s.open()
      await s.snap('home')
    },
  },
  {
    group: 'shell',
    name: 'toast',
    async run(s) {
      await s.open()
      if (s.next && s.narrow) return
      if (s.next) {
        await s.page.route('**/api/prefs', (route) =>
          route.request().method() === 'POST'
            ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"bad_request"}' })
            : route.continue(),
        )
        await dragMid(s, s.page.locator(s.sel.resizer), 520)
        await s.page.mouse.up()
      } else {
        await s.page.route('**/api/messages*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"bad_request"}' }))
        await s.page.locator('.trow[data-id="01J00000000000000000000005"]').click()
      }
      await s.page.waitForSelector(s.sel.toast)
      await s.snap('toast')
    },
  },
  {
    group: 'shell',
    name: 'reconnecting',
    async run(s) {
      await s.page.routeWebSocket(/\/ws/, (ws) => {
        void ws.close()
      })
      await s.page.goto(s.base)
      await s.page.waitForSelector(s.sel.conn)
      await s.snap('reconnecting')
    },
  },
  {
    group: 'shell',
    name: 'pair-page',
    anonymous: true,
    async run(s) {
      await s.page.goto(`${s.base}/pair#c=${CODE}`)
      await s.page.waitForSelector(s.sel.pairOpen)
      await s.snap('pair-valid')
      await s.page.goto(`${s.base}/pair#c=bad`)
      await s.page.reload()
      await s.page.waitForSelector(s.sel.pairInvalid)
      await s.snap('pair-invalid')
    },
  },
  {
    group: 'shell',
    name: 'resizer',
    desktopOnly: true,
    async run(s) {
      await s.open()
      await dragMid(s, s.page.locator(s.sel.resizer), 520)
      await s.snap('resizer-wide')
      await s.page.mouse.up()
      await s.prefs({ sidebarWidth: null })
    },
  },
]
