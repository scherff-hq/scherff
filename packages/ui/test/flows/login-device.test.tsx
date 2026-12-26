import { pickProvider } from '../control/support'
import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import type { Message } from '@scherff/sdk/browser'
import { setUiLocale } from '@scherff/client'
import { CAPS, card, quotaRig as controlRig, dashboard, deliver, flush, machines } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const GEMINI_URL = 'https://accounts.google.com/o/oauth2/v2/auth?x=1'

const GEMINI = { id: 'gemini', label: 'Gemini CLI', capabilities: { ...CAPS, accounts: false, login: true } }

function withGemini() {
  const [first, second, third] = machines()
  if (first === undefined || second === undefined || third === undefined) throw new Error('machines')
  return dashboard({ machines: [{ ...first, providers: [...first.providers, GEMINI] }, second, third] })
}

const loginButton = (rig: ControlRig, id: string): HTMLElement => {
  const found = rig.by('machine', 'id', 'm1')?.querySelector(`[data-testid=${id}]`)
  if (found === null || found === undefined) throw new Error(`no ${id}`)
  return found as HTMLElement
}

async function provider(rig: ControlRig): Promise<void> {
  pickProvider(rig, 'gemini')
  rig.press(loginButton(rig, 'machine-provider-login'))
  await flush()
}

const href = (rig: ControlRig): string | null => rig.one('login-open').getAttribute('href')
const status = (rig: ControlRig): string => rig.one('login-status').textContent

const deviceCard = (n: number): Message => ({
  ...card(n, GEMINI_URL, false, 'gemini'),
  blocks: [
    { type: 'notice', code: 'login_link', params: { url: GEMINI_URL, provider: 'gemini' } },
    { type: 'notice', code: 'enter_code', params: { code: 'ABCD-12345' } },
  ],
})

test('a one-time code is shown instead of the code field and a finished login closes the window', async () => {
  const rig = await controlRig({ dashboard: withGemini() })
  await provider(rig)
  deliver(rig, deviceCard(10))
  expect(href(rig)).toBe(GEMINI_URL)
  expect(rig.one('login-user-code').textContent).toBe('ABCD-12345')
  expect(rig.all('login-code').length).toBe(0)
  expect(rig.all('login-send').length).toBe(0)
  const done = { type: 'notice', code: 'provider_login_ok', params: { provider: 'Gemini CLI', machine: 'mac' } } as const
  deliver(rig, { ...deviceCard(10), blocks: [done] }, 'message.updated')
  expect(rig.all('logindlg').length).toBe(0)
  expect(rig.toasts).toEqual(['Logged in'])
})

test('a failed one-time code login shows the failure and retrying shows the new code', async () => {
  const rig = await controlRig({ dashboard: withGemini() })
  await provider(rig)
  deliver(rig, deviceCard(10))
  const failed = { type: 'notice', code: 'provider_login_failed', params: { provider: 'Gemini CLI', machine: 'mac' } } as const
  deliver(rig, { ...deviceCard(10), blocks: [failed] }, 'message.updated')
  expect(rig.all('login-user-code').length).toBe(0)
  expect(status(rig)).toContain('could not be completed')
  rig.press('login-retry')
  await flush()
  deliver(rig, deviceCard(12))
  expect(rig.all('login-user-code').length).toBe(1)
  expect(rig.all('login-code').length).toBe(0)
})
