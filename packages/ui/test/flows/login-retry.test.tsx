import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { setUiLocale } from '@scherff/client'
import { CAPS, card, quotaRig as controlRig, dashboard, deliver, flush, machines, type } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const GEMINI = { id: 'gemini', label: 'Gemini CLI', capabilities: { ...CAPS, accounts: true, login: true } }
const URL_TEXT = 'https://accounts.google.com/o/oauth2/v2/auth?x=1'
const FAILED = { type: 'notice', code: 'provider_login_failed', params: { provider: 'Gemini CLI', machine: 'mac' } } as const

function board() {
  const [first, second, third] = machines()
  if (first === undefined || second === undefined || third === undefined) throw new Error('machines')
  const gemini = [
    { id: 'default', label: 'a@example.com', isDefault: true, removable: false, loggedIn: true as const },
    { id: 'e5f6a7b8', label: 'b@example.com', isDefault: false, removable: true, loggedOut: true as const },
  ]
  return dashboard({ machines: [{ ...first, providers: [...first.providers, GEMINI], accounts: { ...first.accounts, gemini } }, second, third] })
}

function addGemini(rig: ControlRig): HTMLElement {
  const found = rig.all('machine-login').find((node) => node.getAttribute('data-kind') === 'gemini')
  if (found === undefined) throw new Error('no gemini add button')
  return found
}

function accountLogin(rig: ControlRig): HTMLElement {
  const found = rig.by('account', 'id', 'e5f6a7b8')?.querySelector('[data-testid=account-login]')
  if (found === null || found === undefined) throw new Error('no account login')
  return found as HTMLElement
}

for (const [name, find, which] of [
  ['an add login adds again', addGemini, { add: true }],
  ['an account login keeps its account', accountLogin, { accountId: 'e5f6a7b8' }],
] as const) {
  test(`retrying ${name}`, async () => {
    const rig = await controlRig({ dashboard: board() })
    rig.press(find(rig))
    await flush()
    const link = card(10, URL_TEXT, false, 'gemini')
    deliver(rig, link)
    type(rig, 'login-code', 'abc')
    rig.press('login-send')
    await flush()
    deliver(rig, { ...link, blocks: [FAILED] }, 'message.updated')
    rig.press('login-retry')
    await flush()
    expect(rig.intents()[2]).toEqual({ type: 'provider.login', machineId: 'm1', provider: 'gemini', ...which })
  })
}

for (const code of ['account_saved', 'account_duplicate'] as const) {
  test(`an add login closes its modal when the card is replaced by ${code}`, async () => {
    const rig = await controlRig({ dashboard: board() })
    rig.press(addGemini(rig))
    await flush()
    const link = card(10, URL_TEXT, false, 'gemini')
    deliver(rig, link)
    type(rig, 'login-code', 'abc')
    rig.press('login-send')
    await flush()
    deliver(rig, { ...link, blocks: [{ type: 'notice', code, params: { email: 'c@example.com' } }] }, 'message.updated')
    expect(rig.all('logindlg').length).toBe(0)
  })
}
