import { openSantral } from './helpers'
import type { Screen, Shot } from './session'

function sel(s: Shot): {
  id: (name: string) => string
  chip: (name: string) => string
  resumeRow: string
  action: string
  loginOpen: string
} {
  return {
    id: (name) => (s.next ? `[data-testid=${name}]` : `#${name}`),
    chip: (name) => (s.next ? `[data-testid=${name}] [data-testid=choice]` : `#${name} .nd-row`),
    resumeRow: s.next ? '[data-testid=rs-list] [data-testid=resume-row]' : '#rs-list .nd-row',
    action: s.next ? '[data-testid=flow] [data-testid=action]' : '#flow .act-btn',
    loginOpen: s.next ? '[data-testid=machine-provider-login]' : '.cm-plogin',
  }
}

async function pickChip(s: Shot, id: string, text: string): Promise<void> {
  await s.page.locator(sel(s).chip(id), { hasText: text }).click()
}

const LOGIN_NOTICE = {
  id: '01J00000000000000000070001',
  conversationId: '01J00000000000000000000001',
  author: { kind: 'system' },
  blocks: [{ type: 'notice', code: 'login_link', params: { url: 'https://accounts.example.com/oauth/start?state=abc', provider: 'gemini' } }],
  actions: [],
  notify: false,
  createdAt: Date.parse('2026-12-12T12:29:00.000Z'),
}

export const flowScreens: Screen[] = [
  {
    group: 'flow',
    name: 'new-session',
    async run(s) {
      await s.open()
      await s.page.locator(sel(s).id('newsession')).click()
      await s.page.waitForSelector(sel(s).id('newses'))
      await s.snap('new-session-default')
      await pickChip(s, 'ns-machine', 'pi')
      await s.snap('new-session-provider')
      await pickChip(s, 'ns-fav', 'lab')
      await s.page.locator(sel(s).id('ns-group-search')).focus()
      await s.snap('new-session-group-browse')
    },
  },
  {
    group: 'flow',
    name: 'new-session-santral',
    async run(s) {
      await openSantral(s)
      await s.page.locator(sel(s).id('ctl-new')).click()
      await s.page.waitForSelector(sel(s).id('newses'))
      await s.snap('new-session-from-santral')
    },
  },
  {
    group: 'flow',
    name: 'resume',
    async run(s) {
      await openSantral(s)
      await s.page.locator(sel(s).id('ctl-resume')).click()
      await s.page.waitForSelector(sel(s).resumeRow)
      await s.snap('resume-list')
      await s.page.fill(sel(s).id('rs-search'), 'rail')
      await s.snap('resume-filtered')
      await s.page.fill(sel(s).id('rs-search'), 'nothing here')
      await s.snap('resume-none')
    },
  },
  {
    group: 'flow',
    name: 'wizard',
    async run(s) {
      await openSantral(s)
      await s.page.locator(sel(s).id('ctl-repo')).click()
      await s.page.waitForSelector(sel(s).action)
      await s.snap('wizard-machines')
      await s.page.locator(sel(s).action).first().click()
      await s.snap('wizard-next')
    },
  },
  {
    group: 'flow',
    name: 'login-modal',
    async run(s) {
      await openSantral(s)
      await s.page.locator(sel(s).loginOpen).first().click()
      await s.page.waitForSelector(sel(s).id('logindlg'))
      await s.snap('login-waiting')
      await s.post('emit', LOGIN_NOTICE)
      const open = sel(s).id('login-open')
      await s.page.waitForFunction((selector) => document.querySelector(selector)?.getAttribute('href') !== null, open)
      await s.snap('login-link')
      await s.page.fill(sel(s).id('login-code'), 'abc123')
      await s.snap('login-code')
    },
  },
]
