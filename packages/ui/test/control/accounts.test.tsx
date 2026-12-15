import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { en, setUiLocale } from '@scherff/client'
import { CAPS, CLAUDE, controlRig as baseRig, dashboard, flush, machines } from './support'
import { must } from '../list/support'

const controlRig = (options: Parameters<typeof baseRig>[0] = {}) => baseRig({ section: 'quota', ...options })

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

function marks(el: HTMLElement): string[] {
  return [...(el.querySelectorAll('[data-testid=account-label], [data-testid=chip]') as unknown as HTMLElement[])].map((node) => node.textContent)
}

function bars(el: HTMLElement | undefined): (string | null)[][] {
  return [...(el?.querySelectorAll('[data-testid=usage-bar]') ?? [])].map((bar) => [
    bar.getAttribute('data-kind'),
    bar.getAttribute('data-label'),
    bar.getAttribute('data-percent'),
  ])
}

const GEMINI = { id: 'gemini', label: 'Gemini', capabilities: { ...CAPS, accounts: false, login: true } }
const geminiUsage = { limits: [{ id: 'g', label: 'Gemini Models', window: 'weekly' as const, utilization: 99.54, resetsAt: '2026-12-14T09:15:41Z' }] }
const claudeUsage = {
  sevenDay: { utilization: 85, resetsAt: '2026-12-12T08:59:59.912223+00:00' },
  limits: [{ id: 'f', label: 'Fable', window: 'weekly' as const, utilization: 2 }],
}

function geminiRig(accounts: Record<string, unknown[]>, providers = [CLAUDE, GEMINI]) {
  const [first, ...rest] = machines()
  if (first === undefined) throw new Error('no machine')
  return controlRig({ dashboard: dashboard({ machines: [{ ...first, accounts: accounts as typeof first.accounts, providers }, ...rest] }) })
}

test('every account row shows its label, the default and logged out marks and removes only removable ones', async () => {
  const rig = await controlRig()
  expect(rig.all('account').map(marks)).toEqual([
    ['main@x', en['control.default']],
    ['work@x'],
    ['old@x', en['control.logged_out']],
    ['pi@x', en['control.default']],
  ])
  expect(rig.by('account', 'id', 'a1')?.querySelectorAll('[data-testid=account-remove]').length).toBe(0)
  expect(rig.by('account', 'id', 'a2')?.querySelectorAll('[data-testid=account-remove]').length).toBe(1)
})

test('a machine without accounts for any provider shows no account controls', async () => {
  const rig = await controlRig({ dashboard: dashboard({ machines: machines().map((machine) => ({ ...machine, accounts: {} })) }) })
  expect(rig.all('account').length).toBe(0)
  expect(rig.all('machine-login').length).toBe(0)
  expect(rig.all('account-remove').length).toBe(0)
})

test('an offline machine offers no sign in', async () => {
  const rig = await controlRig()
  expect(rig.by('machine', 'id', 'm3')?.querySelectorAll('[data-testid=machine-login]').length).toBe(0)
  expect(rig.by('machine', 'id', 'm1')?.querySelectorAll('[data-testid=machine-login]').length).toBe(1)
})

test('removing an account asks first and sends confirm only after the answer', async () => {
  const rig = await controlRig()
  const remove = must(rig.by('account', 'id', 'a2')?.querySelector<HTMLElement>('[data-testid=account-remove]'))
  rig.answers.confirm = false
  rig.press(remove)
  await flush()
  expect(rig.confirms).toEqual([en['control.remove_confirm'].replace('{account}', 'work@x')])
  expect(rig.intents()).toEqual([])
  rig.answers.confirm = true
  rig.press(remove)
  await flush()
  expect(rig.intents()).toEqual([{ type: 'account.remove', machineId: 'm1', provider: 'claude', accountId: 'a2', confirm: true }])
})

test('a logged out gemini row shows the state and a login button that starts the provider login', async () => {
  const rig = await geminiRig({ gemini: [{ id: 'default', label: 'default', isDefault: true, removable: false, loggedOut: true }] })
  expect(rig.by('account', 'id', 'default')?.textContent).toContain(en['control.logged_out'])
  rig.press('account-login')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'provider.login', machineId: 'm1', provider: 'gemini' }])
  expect(rig.state.login).toMatchObject({ machineId: 'm1', provider: 'gemini', kind: 'provider' })
  expect(rig.all('machine-provider-login').length).toBe(0)
  expect(rig.by('machine', 'id', 'm1')?.querySelectorAll('[data-testid=machine-login]').length).toBe(0)
})

test('a signed in gemini row shows the mark, one bar per limit and no login button', async () => {
  const rig = await geminiRig({ gemini: [{ id: 'default', label: 'a@example.com', isDefault: true, removable: false, loggedIn: true, usage: geminiUsage }] })
  expect(rig.by('account', 'id', 'default')?.textContent).toContain(en['control.logged_in'])
  expect(bars(rig.by('account', 'id', 'default'))).toEqual([['weekly', 'Gemini Models', '100']])
  expect(rig.all('account-login').length).toBe(0)
})

test('falls back to the provider login button when no rows are listed', async () => {
  const rig = await geminiRig({ claude: [{ id: 'a1', label: 'main@x', isDefault: true, removable: false }] })
  expect(rig.all('machine-provider-login').map((el) => el.getAttribute('data-kind'))).toEqual(['gemini'])
})

test('a claude row with a Fable limit draws two bars', async () => {
  const rig = await geminiRig({ claude: [{ id: 'a1', label: 'main@x', isDefault: true, removable: false, usage: claudeUsage }] })
  expect(bars(rig.by('account', 'id', 'a1'))).toEqual([
    ['weekly', null, '85'],
    ['weekly', 'Fable', '2'],
  ])
})

test('rows name their provider when the machine lists accounts for more than one provider', async () => {
  const rig = await geminiRig({
    claude: [{ id: 'a1', label: 'same@x', isDefault: false, removable: true }],
    gemini: [{ id: 'default', label: 'same@x', isDefault: true, removable: false }],
  })
  expect(rig.all('account-provider').map((el) => el.textContent)).toEqual(['Claude', 'Gemini'])
})

test('rows carry no provider name when only one provider has accounts', async () => {
  const rig = await geminiRig({ claude: [{ id: 'a1', label: 'main@x', isDefault: true, removable: false }] })
  expect(rig.all('account-provider').length).toBe(0)
})

const GEMINI_ACCOUNTS = { ...GEMINI, capabilities: { ...CAPS, accounts: true, login: true } }
const geminiTwo = {
  gemini: [
    { id: 'default', label: 'a@example.com', isDefault: true, removable: false, loggedIn: true },
    { id: 'e5f6a7b8', label: 'b@example.com', isDefault: false, removable: true, loggedIn: true },
  ],
}

test('gemini add button starts an add login', async () => {
  const rig = await geminiRig(geminiTwo, [CLAUDE, GEMINI_ACCOUNTS])
  rig.press(must(rig.all('machine-login').find((el) => el.getAttribute('data-kind') === 'gemini')))
  await flush()
  expect(rig.intents()).toEqual([{ type: 'provider.login', machineId: 'm1', provider: 'gemini', add: true }])
  expect(rig.state.login).toMatchObject({ machineId: 'm1', provider: 'gemini', kind: 'provider', add: true })
})

test('claude add button keeps the account login', async () => {
  const rig = await geminiRig({ claude: [{ id: 'a1', label: 'main@x', isDefault: true, removable: false }] }, [CLAUDE, GEMINI_ACCOUNTS])
  rig.press(must(rig.all('machine-login').find((el) => el.getAttribute('data-kind') === 'claude')))
  await flush()
  expect(rig.intents()).toEqual([{ type: 'account.loginStart', machineId: 'm1', provider: 'claude' }])
  expect(rig.state.login).toMatchObject({ provider: 'claude', kind: 'account' })
})

test('a logged out gemini account row logs that account in', async () => {
  const rig = await geminiRig(
    { gemini: [geminiTwo.gemini[0], { id: 'e5f6a7b8', label: 'b@example.com', isDefault: false, removable: true, loggedOut: true }] },
    [CLAUDE, GEMINI_ACCOUNTS],
  )
  rig.press(must(rig.by('account', 'id', 'e5f6a7b8')?.querySelector<HTMLElement>('[data-testid=account-login]')))
  await flush()
  expect(rig.intents()).toEqual([{ type: 'provider.login', machineId: 'm1', provider: 'gemini', accountId: 'e5f6a7b8' }])
})

test('removing a gemini account names its provider', async () => {
  const rig = await geminiRig(geminiTwo, [CLAUDE, GEMINI_ACCOUNTS])
  rig.answers.confirm = true
  rig.press(must(rig.by('account', 'id', 'e5f6a7b8')?.querySelector<HTMLElement>('[data-testid=account-remove]')))
  await flush()
  expect(rig.intents()).toEqual([{ type: 'account.remove', machineId: 'm1', provider: 'gemini', accountId: 'e5f6a7b8', confirm: true }])
})

function installRig(patch: { installable?: { id: string; label: string }[]; installing?: string[]; online?: boolean }) {
  const [first, ...rest] = machines()
  if (first === undefined) throw new Error('no machine')
  return controlRig({ dashboard: dashboard({ machines: [{ ...first, ...patch }, ...rest] }) })
}

test('an online machine shows one install button per installable provider and the click asks the hub', async () => {
  const rig = await installRig({ installable: [{ id: 'gemini', label: 'Gemini' }] })
  expect(rig.all('machine-install').map((b) => [b.getAttribute('data-kind'), b.textContent])).toEqual([
    ['gemini', en['control.install_provider'].replace('{provider}', 'Gemini')],
  ])
  rig.press('machine-install')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'provider.install', machineId: 'm1', provider: 'gemini' }])
})

test('a machine without Claude offers installing it instead of adding an account, and a machine with Claude keeps adding', async () => {
  const missing = await installRig({ installable: [{ id: 'claude', label: 'Claude' }] })
  expect(missing.all('machine-install').map((b) => b.textContent)).toEqual([en['control.install_provider'].replace('{provider}', 'Claude')])
  const without = missing.all('machine-login').length
  cleanup()
  const present = await installRig({ installable: [] })
  expect(present.all('machine-install').length).toBe(0)
  expect(present.all('machine-login').length).toBe(without + 1)
})

test('an install that is running shows its button as pending and disabled', async () => {
  const rig = await installRig({ installable: [{ id: 'gemini', label: 'Gemini' }], installing: ['gemini'] })
  const button = rig.one('machine-install')
  expect(button.getAttribute('aria-disabled')).toBe('true')
  expect(button.querySelector('[data-testid=spinner]')).not.toBeNull()
})

test('no install button when nothing is installable, when the list is missing, or when the machine is offline', async () => {
  for (const patch of [{ installable: [] }, {}, { installable: [{ id: 'gemini', label: 'Gemini' }], online: false }]) {
    const rig = await installRig(patch)
    expect(rig.all('machine-install').length).toBe(0)
    cleanup()
  }
})

test('once Gemini is installed the install button is gone and its normal login button shows up by itself', async () => {
  const rig = await installRig({ installable: [{ id: 'gemini', label: 'Gemini' }] })
  expect(rig.all('machine-install').length).toBe(1)
  expect(rig.all('machine-provider-login').length).toBe(0)
  const [first, ...rest] = machines()
  if (first === undefined) throw new Error('no machine')
  rig.update(() => {
    rig.state.dashboard = dashboard({ machines: [{ ...first, installable: [], providers: [CLAUDE, GEMINI] }, ...rest] })
    for (const listener of rig.state.listeners) listener()
  })
  expect(rig.all('machine-install').length).toBe(0)
  expect(rig.all('machine-provider-login').map((el) => el.getAttribute('data-kind'))).toEqual(['gemini'])
})

test('only an online machine with a provider that declares login shows a provider login button', async () => {
  const PLAIN = { id: 'plain', label: 'Plain', capabilities: { ...CAPS, accounts: false, login: false } }
  const [first, second, third] = machines()
  if (first === undefined || second === undefined || third === undefined) throw new Error('machines')
  const providers = [GEMINI, PLAIN]
  const rig = await controlRig({
    dashboard: dashboard({
      machines: [
        { ...first, accounts: {}, providers: [...first.providers, ...providers] },
        { ...second, accounts: {} },
        { ...third, providers },
      ],
    }),
  })
  expect(rig.all('machine-provider-login').map((el) => el.getAttribute('data-kind'))).toEqual(['gemini'])
})
