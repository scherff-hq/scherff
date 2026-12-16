import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup } from '@testing-library/react'
import { t } from '@scherff/sdk/browser'
import type { Message } from '@scherff/sdk/browser'
import { hiddenInChat, setUiLocale } from '@scherff/client'
import { message, ulid } from '../support'
import { CAPS, card, quotaRig as controlRig, dashboard, deliver, flush, key, machines, type } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const CONTROL = ulid(2)
const URL_TEXT = 'https://claude.ai/oauth/authorize?code=true&state=abc'
const GEMINI_URL = 'https://accounts.google.com/o/oauth2/v2/auth?x=1'

const GEMINI = { id: 'gemini', label: 'Gemini CLI', capabilities: { ...CAPS, accounts: false, login: true } }

function withGemini() {
  const [first, second, third] = machines()
  if (first === undefined || second === undefined || third === undefined) throw new Error('machines')
  return dashboard({ machines: [{ ...first, providers: [...first.providers, GEMINI] }, second, third] })
}

function notice(n: number, code: 'account_saved' | 'login_failed', params?: Record<string, string>): Message {
  return message(n, CONTROL, { author: { kind: 'system' }, blocks: [{ type: 'notice', code, ...(params === undefined ? {} : { params }) }], actions: [] })
}

const loginButton = (rig: ControlRig, id: string): HTMLElement => {
  const found = rig.by('machine', 'id', 'm1')?.querySelector(`[data-testid=${id}]`)
  if (found === null || found === undefined) throw new Error(`no ${id}`)
  return found as HTMLElement
}

async function account(rig: ControlRig): Promise<void> {
  rig.press(loginButton(rig, 'machine-login'))
  await flush()
}

async function provider(rig: ControlRig): Promise<void> {
  rig.press(loginButton(rig, 'machine-provider-login'))
  await flush()
}

const value = (rig: ControlRig, id: string): string => (rig.one(id) as HTMLInputElement).value
const readOnly = (rig: ControlRig, id: string): boolean => (rig.one(id) as HTMLInputElement).readOnly
const href = (rig: ControlRig): string | null => rig.one('login-open').getAttribute('href')
const status = (rig: ControlRig): string => rig.one('login-status').textContent
const types = (rig: ControlRig): string[] => rig.intents().map((item) => (item as { type: string }).type)

test('starting an account login opens a waiting modal with no link yet', async () => {
  const rig = await controlRig()
  await account(rig)
  expect(rig.intents()).toEqual([{ type: 'account.loginStart', machineId: 'm1', provider: 'claude' }])
  expect(rig.all('logindlg').length).toBe(1)
  expect(href(rig)).toBe(null)
})

test('the link card puts the link inside the modal and the chat no longer lists it', async () => {
  const rig = await controlRig()
  await account(rig)
  const link = card(10, URL_TEXT, true)
  expect(hiddenInChat(rig.state, link)).toBe(false)
  deliver(rig, link)
  expect(href(rig)).toBe(URL_TEXT)
  expect(href(rig)).toBe(URL_TEXT)
  expect(hiddenInChat(rig.state, link)).toBe(true)
})

test('a finished or cancelled login leaves its link card out of the chat', async () => {
  const rig = await controlRig()
  await account(rig)
  const link = card(10, URL_TEXT, true)
  deliver(rig, link)
  rig.press('login-cancel')
  await flush()
  deliver(rig, { ...link, actions: [] }, 'message.updated')
  expect(hiddenInChat(rig.state, { ...link, actions: [] })).toBe(true)
})

test('a link that is not http or https is shown as text but never opened', async () => {
  const rig = await controlRig()
  await account(rig)
  deliver(rig, card(10, 'javascript:alert(1)', true))
  expect(href(rig)).toBe(null)
  expect(rig.one('login-open').getAttribute('aria-disabled')).toBe('true')
})

test('the code is sent as an account code with spaces removed, cleared from the input and never kept in the state', async () => {
  const rig = await controlRig()
  await account(rig)
  deliver(rig, card(10, URL_TEXT, true))
  type(rig, 'login-code', ' abc 123 ')
  rig.press('login-send')
  await flush()
  expect(rig.intents()[1]).toEqual({ type: 'account.loginCode', machineId: 'm1', provider: 'claude', code: 'abc123' })
  expect(value(rig, 'login-code')).toBe('')
  expect(rig.state.drafts.size).toBe(0)
  expect(JSON.stringify([...rig.state.messages.values()])).not.toContain('abc123')
})

test('a refused code keeps the modal open, shows the catalog text inside it and keeps the field empty', async () => {
  const rig = await controlRig()
  await account(rig)
  deliver(rig, card(10, URL_TEXT, true))
  rig.result.value = { ok: false, code: 'offline' }
  type(rig, 'login-code', 'zzz')
  rig.press('login-send')
  await flush()
  expect(status(rig)).toBe(t('en', 'offline'))
  expect(rig.toasts).toEqual([])
  expect(rig.all('logindlg').length).toBe(1)
  expect(value(rig, 'login-code')).toBe('')
  expect(readOnly(rig, 'login-code')).toBe(false)
  expect(rig.all('login-retry').length).toBe(0)
})

test('a login_gone refusal shows the error with a retry button and hides the code field', async () => {
  const rig = await controlRig()
  await account(rig)
  deliver(rig, card(10, URL_TEXT, true))
  rig.result.value = { ok: false, code: 'login_gone' }
  type(rig, 'login-code', 'zzz')
  rig.press('login-send')
  await flush()
  expect(status(rig)).toBe(t('en', 'login_gone'))
  expect(rig.all('login-code').length).toBe(0)
  expect(rig.all('login-send').length).toBe(0)
  expect(rig.one('login-retry').textContent).toBe('Try again')
})

test('the retry button is Turkish in the Turkish locale', async () => {
  const rig = await controlRig({ locale: 'tr' })
  await account(rig)
  deliver(rig, card(10, URL_TEXT, true))
  rig.result.value = { ok: false, code: 'login_gone' }
  type(rig, 'login-code', 'zzz')
  rig.press('login-send')
  await flush()
  expect(rig.one('login-retry').textContent).toBe('Tekrar dene')
})

test('retrying an account login starts it again and waits for the new link before showing the code field', async () => {
  const rig = await controlRig()
  await account(rig)
  const link = card(10, URL_TEXT, true)
  deliver(rig, link)
  type(rig, 'login-code', 'abc')
  rig.press('login-send')
  await flush()
  deliver(rig, { ...link, actions: [] }, 'message.updated')
  deliver(rig, notice(11, 'login_failed'))
  rig.press('login-retry')
  await flush()
  expect(rig.intents()[2]).toEqual({ type: 'account.loginStart', machineId: 'm1', provider: 'claude' })
  expect(rig.all('logindlg').length).toBe(1)
  expect(rig.all('login-retry').length).toBe(0)
  expect(rig.all('login-code').length).toBe(0)
  expect(rig.all('login-send').length).toBe(0)
  expect(href(rig)).toBe(null)
  expect(status(rig)).toBe('Preparing the sign in link…')
  deliver(rig, card(12, GEMINI_URL, true))
  expect(href(rig)).toBe(GEMINI_URL)
  expect(rig.all('login-code').length).toBe(1)
  expect(readOnly(rig, 'login-code')).toBe(false)
  expect(rig.all('login-send').length).toBe(1)
  expect(status(rig)).toBe('')
})

test('retrying a provider login starts that provider again', async () => {
  const rig = await controlRig({ dashboard: withGemini() })
  await provider(rig)
  const link = card(10, GEMINI_URL, false, 'gemini')
  deliver(rig, link)
  type(rig, 'login-code', 'abc')
  rig.press('login-send')
  await flush()
  const failed = { type: 'notice', code: 'provider_login_failed', params: { provider: 'Gemini CLI', machine: 'mac' } } as const
  deliver(rig, { ...link, blocks: [failed] }, 'message.updated')
  rig.press('login-retry')
  await flush()
  expect(rig.intents()[2]).toEqual({ type: 'provider.login', machineId: 'm1', provider: 'gemini' })
  deliver(rig, card(12, GEMINI_URL, false, 'gemini'))
  expect(href(rig)).toBe(GEMINI_URL)
  expect(rig.all('login-code').length).toBe(1)
})

test('a refused retry shows its error and keeps the retry button', async () => {
  const rig = await controlRig()
  await account(rig)
  const link = card(10, URL_TEXT, true)
  deliver(rig, link)
  type(rig, 'login-code', 'abc')
  rig.press('login-send')
  await flush()
  deliver(rig, { ...link, actions: [] }, 'message.updated')
  deliver(rig, notice(11, 'login_failed'))
  rig.result.value = { ok: false, code: 'offline' }
  rig.press('login-retry')
  await flush()
  expect(status(rig)).toBe(t('en', 'offline'))
  expect(rig.all('login-retry').length).toBe(1)
})

test('an empty code sends nothing', async () => {
  const rig = await controlRig()
  await account(rig)
  deliver(rig, card(10, URL_TEXT, true))
  type(rig, 'login-code', '  ')
  rig.press('login-send')
  await flush()
  expect(rig.intents().length).toBe(1)
})

test('cancelling an account login sends the cancel action of the card and closes the modal', async () => {
  const rig = await controlRig()
  await account(rig)
  deliver(rig, card(10, URL_TEXT, true))
  rig.press('login-cancel')
  await flush()
  expect(rig.intents()[1]).toEqual({ type: 'account.loginCancel', machineId: 'm1', provider: 'claude', key: 'k1' })
  expect(rig.all('logindlg').length).toBe(0)
  expect(rig.state.login).toBeUndefined()
})

test('cancelling before the link arrives cancels the login without a key', async () => {
  const rig = await controlRig()
  await account(rig)
  rig.press('login-cancel')
  await flush()
  expect(rig.intents()[1]).toEqual({ type: 'account.loginCancel', machineId: 'm1', provider: 'claude' })
  expect(rig.all('logindlg').length).toBe(0)
})

test('the modal closes when the card is cleared because the login finished', async () => {
  const rig = await controlRig()
  await account(rig)
  const link = card(10, URL_TEXT, true)
  deliver(rig, link)
  deliver(rig, { ...link, actions: [] }, 'message.updated')
  expect(rig.all('logindlg').length).toBe(0)
  expect(rig.state.login).toBeUndefined()
})

test('a refused login start opens no modal', async () => {
  const rig = await controlRig()
  rig.result.value = { ok: false, code: 'offline' }
  rig.press(loginButton(rig, 'machine-login'))
  await flush()
  expect(rig.all('logindlg').length).toBe(0)
  expect(rig.toasts).toEqual([t('en', 'offline')])
})

test('Escape cancels like the cancel button', async () => {
  const rig = await controlRig()
  await account(rig)
  deliver(rig, card(10, URL_TEXT, true))
  key(rig, 'logindlg', 'Escape')
  await flush()
  expect(rig.intents()[1]).toMatchObject({ type: 'account.loginCancel' })
  expect(rig.all('logindlg').length).toBe(0)
})

test('a provider login sends a provider code and locks the modal', async () => {
  const rig = await controlRig({ dashboard: withGemini() })
  await provider(rig)
  expect(rig.intents()).toEqual([{ type: 'provider.login', machineId: 'm1', provider: 'gemini' }])
  deliver(rig, card(10, URL_TEXT, false))
  expect(rig.one('login-open')).toBeDefined()
  type(rig, 'login-code', ' 4/0Ab C-d\n')
  rig.press('login-send')
  await flush()
  expect(rig.intents()[1]).toEqual({ type: 'provider.loginCode', machineId: 'm1', provider: 'gemini', code: '4/0AbC-d' })
  expect(types(rig)).toEqual(['provider.login', 'provider.loginCode'])
  expect(rig.one('login-cancel').getAttribute('aria-disabled')).toBe('true')
})

test('the provider modal closes when its card is replaced by the result', async () => {
  const rig = await controlRig({ dashboard: withGemini() })
  await provider(rig)
  const link = card(10, URL_TEXT, false)
  deliver(rig, link)
  deliver(rig, { ...link, blocks: [{ type: 'notice', code: 'provider_login_ok', params: { provider: 'Gemini CLI', machine: 'mac' } }] }, 'message.updated')
  expect(rig.all('logindlg').length).toBe(0)
})

test('a provider login ignores an earlier finished link card of another provider', async () => {
  const rig = await controlRig({ dashboard: withGemini() })
  deliver(rig, card(5, URL_TEXT, false, 'claude'))
  await provider(rig)
  expect(href(rig)).toBe(null)
  expect(href(rig)).toBe(null)
  deliver(rig, card(6, GEMINI_URL, false, 'gemini'))
  expect(href(rig)).toBe(GEMINI_URL)
})

test('an account login ignores a link card of another provider', async () => {
  const rig = await controlRig()
  await account(rig)
  deliver(rig, card(7, GEMINI_URL, true, 'gemini'))
  expect(href(rig)).toBe(null)
})

test('the account button and modal title name the provider from the data', async () => {
  const rig = await controlRig()
  expect(loginButton(rig, 'machine-login').textContent).toBe('Add Claude account')
  await account(rig)
  expect(rig.one('logindlg-title').textContent).toBe('Add Claude account')
})

test('the provider modal title names the provider and not Claude', async () => {
  const rig = await controlRig({ dashboard: withGemini() })
  await provider(rig)
  expect(rig.one('logindlg-title').textContent).toBe('Log in to Gemini CLI')
})

test('the titles are Turkish in the Turkish locale', async () => {
  const rig = await controlRig({ dashboard: withGemini(), locale: 'tr' })
  expect(loginButton(rig, 'machine-login').textContent).toBe('Claude hesabı ekle')
  await provider(rig)
  expect(rig.one('logindlg-title').textContent).toBe('Gemini CLI girişi')
})

test('sending a code locks the modal with a spinner and keeps the code until the send is accepted', async () => {
  const rig = await controlRig()
  await account(rig)
  deliver(rig, card(10, URL_TEXT, true))
  type(rig, 'login-code', 'abc')
  rig.press('login-send')
  expect(value(rig, 'login-code')).toBe('abc')
  expect(readOnly(rig, 'login-code')).toBe(true)
  expect(rig.one('login-send').getAttribute('aria-disabled')).toBe('true')
  expect(rig.one('login-cancel').getAttribute('aria-disabled')).toBe('true')
  expect(rig.one('login-send').querySelectorAll('[data-testid=spinner]').length).toBe(1)
  expect(status(rig)).toBe('Verifying the sign in…')
  await flush()
  expect(rig.all('logindlg').length).toBe(1)
  expect(value(rig, 'login-code')).toBe('')
  expect(readOnly(rig, 'login-code')).toBe(true)
  expect(status(rig)).toBe('Verifying the sign in…')
})

test('the verifying line is Turkish in the Turkish locale', async () => {
  const rig = await controlRig({ locale: 'tr' })
  await account(rig)
  deliver(rig, card(10, URL_TEXT, true))
  type(rig, 'login-code', 'abc')
  rig.press('login-send')
  expect(status(rig)).toBe('Giriş doğrulanıyor…')
  await flush()
})

test('a successful account login closes the modal once the result arrives', async () => {
  const rig = await controlRig()
  await account(rig)
  const link = card(10, URL_TEXT, true)
  deliver(rig, link)
  type(rig, 'login-code', 'abc')
  rig.press('login-send')
  await flush()
  deliver(rig, { ...link, actions: [] }, 'message.updated')
  expect(rig.all('logindlg').length).toBe(1)
  deliver(rig, notice(11, 'account_saved', { email: 'a@b.c' }))
  expect(rig.all('logindlg').length).toBe(0)
  expect(rig.state.login).toBeUndefined()
})

test('a failed account login shows the failure inside the modal and frees it for a new code', async () => {
  const rig = await controlRig()
  await account(rig)
  const link = card(10, URL_TEXT, true)
  deliver(rig, link)
  type(rig, 'login-code', 'abc')
  rig.press('login-send')
  await flush()
  deliver(rig, { ...link, actions: [] }, 'message.updated')
  deliver(rig, notice(11, 'login_failed'))
  expect(rig.all('logindlg').length).toBe(1)
  expect(status(rig)).toBe(t('en', 'login_failed'))
  expect(rig.all('login-code').length).toBe(0)
  expect(rig.all('login-retry').length).toBe(1)
})

test('a failed provider login shows the failure inside the modal', async () => {
  const rig = await controlRig({ dashboard: withGemini() })
  await provider(rig)
  const link = card(10, GEMINI_URL, false, 'gemini')
  deliver(rig, link)
  type(rig, 'login-code', 'abc')
  rig.press('login-send')
  await flush()
  const failed = { type: 'notice', code: 'provider_login_failed', params: { provider: 'Gemini CLI', machine: 'mac' } } as const
  deliver(rig, { ...link, blocks: [failed] }, 'message.updated')
  expect(rig.all('logindlg').length).toBe(1)
  expect(status(rig)).toBe(t('en', 'provider_login_failed', { provider: 'Gemini CLI', machine: 'mac' }))
  expect(rig.all('login-retry').length).toBe(1)
  expect(rig.all('login-code').length).toBe(0)
})

test('closing a provider modal before sending a code sends no cancel', async () => {
  const rig = await controlRig({ dashboard: withGemini() })
  await provider(rig)
  deliver(rig, card(10, GEMINI_URL, false, 'gemini'))
  rig.press('login-cancel')
  await flush()
  expect(types(rig)).toEqual(['provider.login'])
  expect(rig.all('logindlg').length).toBe(0)
})

test('the modal follows the santral and the backdrop closes it like cancel', async () => {
  const rig = await controlRig()
  await account(rig)
  act(() => {
    rig.one('logindlg-backdrop').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  })
  await flush()
  expect(rig.all('logindlg').length).toBe(0)
  expect(rig.intents()[1]).toEqual({ type: 'account.loginCancel', machineId: 'm1', provider: 'claude' })
})

test('Enter in the code field sends the code', async () => {
  const rig = await controlRig()
  await account(rig)
  deliver(rig, card(10, URL_TEXT, true))
  type(rig, 'login-code', 'abc')
  key(rig, 'login-code', 'Enter')
  await flush()
  expect(rig.intents()[1]).toEqual({ type: 'account.loginCode', machineId: 'm1', provider: 'claude', code: 'abc' })
})
