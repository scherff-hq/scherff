import { openSantral } from './helpers'
import type { Screen } from './session'

export const setScreens: Screen[] = [
  {
    group: 'set',
    name: 'settings',
    async run(s) {
      await openSantral(s)
      await s.page.locator(s.next ? '[data-testid=ctl-logout]' : '#ctl-logout').scrollIntoViewIfNeeded()
      await s.snap('settings')
    },
  },
  {
    group: 'set',
    name: 'language',
    async run(s) {
      await openSantral(s)
      await s.page.locator(s.next ? '[data-testid=setting-language]' : '.dset[data-kind=language]').click()
      await s.page.waitForTimeout(600)
      await s.snap('language-turkish-santral')
      await s.prefs({ locale: 'en' })
    },
  },
]
