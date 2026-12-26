import { pickProvider } from '../control/support'
import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { setUiLocale } from '@scherff/client'
import { message, ulid } from '../support'
import { CAPS, card, controlRig as santralRig, quotaRig as controlRig, dashboard, deliver, flush, machines, type } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const CONTROL = ulid(2)
const GEMINI_URL = 'https://accounts.google.com/o/oauth2/v2/auth?x=1'
const GEMINI = { id: 'gemini', label: 'Gemini CLI', capabilities: { ...CAPS, accounts: false, login: true } }

function withGemini() {
  const [first, second, third] = machines()
  if (first === undefined || second === undefined || third === undefined) throw new Error('machines')
  return dashboard({ machines: [{ ...first, providers: [...first.providers, GEMINI] }, second, third] })
}

const href = (rig: ControlRig): string | null => rig.one('login-open').getAttribute('href')
const status = (rig: ControlRig): string => rig.one('login-status').textContent

async function provider(rig: ControlRig): Promise<void> {
  pickProvider(rig, 'gemini')
  const found = rig.by('machine', 'id', 'm1')?.querySelector('[data-testid=machine-provider-login]')
  if (found === null || found === undefined) throw new Error('no provider login')
  rig.press(found as HTMLElement)
  await flush()
}

test('the login button on a feed card opens the login modal with an open button and a single code field and closes it with a toast once logged in', async () => {
  const offer = message(10, CONTROL, {
    author: { kind: 'system' },
    actions: [[{ id: ulid(901), action: { type: 'provider.login', machineId: 'm1', provider: 'gemini' }, label: { code: 'button_provider_login' } }]],
  })
  const rig = await santralRig({ dashboard: withGemini(), history: [offer] })
  await flush()
  expect(rig.text('santral-pending-text')).toBe('1 waiting for action')
  rig.press('santral-pending')
  await flush()
  const button = rig.one('feed').querySelector<HTMLElement>('[data-testid=action]')
  if (button === null) throw new Error('no action button')
  rig.press(button)
  await flush()
  expect(rig.all('logindlg').length).toBe(1)
  expect(rig.all('login-link').length).toBe(0)
  expect(rig.one('login-open').getAttribute('aria-disabled')).toBe('true')
  deliver(rig, card(11, GEMINI_URL, false, 'gemini'))
  expect(rig.one('login-open').textContent).toBe('Open login page')
  expect(href(rig)).toBe(GEMINI_URL)
  expect(rig.one('login-send').textContent).toBe('Submit')
  expect(rig.all('login-code').length).toBe(1)
  type(rig, 'login-code', 'abc')
  rig.press('login-send')
  await flush()
  expect(rig.intents().at(-1)).toEqual({ type: 'provider.loginCode', machineId: 'm1', provider: 'gemini', code: 'abc' })
  const ok = { type: 'notice' as const, code: 'provider_login_ok' as const, params: { provider: 'Gemini CLI', machine: 'mac' } }
  deliver(rig, { ...card(11, GEMINI_URL, false, 'gemini'), blocks: [ok], actions: [] }, 'message.updated')
  deliver(rig, { ...offer, actions: [] }, 'message.updated')
  expect(rig.all('logindlg').length).toBe(0)
  expect(rig.toasts).toEqual(['Logged in'])
  expect(rig.all('santral-pending').length).toBe(0)
})

test('a failed provider login shows a plain failure without the raw terminal line', async () => {
  const rig = await controlRig({ dashboard: withGemini() })
  await provider(rig)
  const link = card(10, GEMINI_URL, false, 'gemini')
  deliver(rig, link)
  type(rig, 'login-code', 'abc')
  rig.press('login-send')
  await flush()
  const reason = 'Then paste the authorization code, or the full URL of the page you land on, and press Enter:'
  const failed = { type: 'notice' as const, code: 'provider_login_failed_reason' as const, params: { provider: 'Gemini CLI', machine: 'mac', reason } }
  deliver(rig, { ...link, blocks: [failed] }, 'message.updated')
  expect(status(rig)).not.toContain('Enter:')
  expect(status(rig)).toContain('could not be completed')
  expect(rig.all('login-retry').length).toBe(1)
})
