import { afterEach, expect, test } from 'bun:test'
import { cleanRigs, fakeCore, ulid } from '@scherff/sdk/testing'
import { createShortKeys } from '../../src/control/short-keys'
import { renderDashboard } from '../../src/control/render'
import type { DashboardView } from '../../src/control/render'
import { CAPABILITIES, CLAUDE_PROVIDER, dashboardState, machineEntry, sessionEntry } from '../support/dashboard-state'

afterEach(cleanRigs)

const NOW = Date.parse('2026-12-09T10:00:00Z')

function texts(view: DashboardView): string[][] {
  return view.rows.map((row) => row.map((button) => button.text))
}

test('an empty dashboard shows the title, the mode line and the empty text', () => {
  const view = renderDashboard(dashboardState(), 'en', NOW)
  expect(view.html).toBe('🎛 Control\nMode: 🏠 At desk · Mirror: 💬 Replies only\nNo live sessions.')
})

test('the same dashboard in Turkish uses the Turkish catalog', () => {
  const view = renderDashboard(dashboardState({ mode: 'away', mirror: 'full' }), 'tr', NOW)
  expect(view.html).toBe('🎛 Santral\nMod: 📱 Uzakta · Ayna: 🔍 Tam\nCanlı oturum yok.')
})

test('a session with a context line and a switchable account gets a detail line, others only a row', () => {
  const view = renderDashboard(
    dashboardState({
      sessions: [
        sessionEntry(1, { status: 'busy', context: { used: 50_000, limit: 200_000 }, account: 'work' }),
        sessionEntry(2, { status: 'awaiting_permission' }),
      ],
    }),
    'en',
    NOW,
  )
  expect(view.html).toContain('⏳ Session 1\n🧠 context 50k / 200k (25%) · 👤 work')
  expect(view.html).not.toContain('Session 2')
  expect(texts(view)[1]?.[0]).toBe('🔐 Session 2')
})

test('titles and labels are escaped', () => {
  const view = renderDashboard(dashboardState({ sessions: [sessionEntry(1, { title: '<b>&x', account: 'a<b>', context: { used: 1, limit: 2 } })] }), 'en', NOW)
  expect(view.html).toContain('&lt;b&gt;&amp;x')
  expect(view.html).toContain('👤 a&lt;b&gt;')
  expect(view.html).not.toContain('<b>')
})

test('each live session row is the ping button, the core actions and nothing else', () => {
  const view = renderDashboard(dashboardState({ sessions: [sessionEntry(1)] }), 'en', NOW)
  expect(texts(view)[0]).toEqual(['🟢 Session 1', '⏹ Close'])
  expect(view.rows[0]?.[0]?.data).toBe(`p:${ulid(1)}`)
  expect(view.rows[0]?.[1]?.action).toEqual({ type: 'session.close', conversationId: ulid(1), confirm: false })
})

test('machines are listed when there are several or one is offline, with accounts and usage', () => {
  const one = renderDashboard(dashboardState({ machines: [machineEntry()] }), 'en', NOW)
  expect(one.html).not.toContain('🖥')
  const several = renderDashboard(
    dashboardState({
      machines: [
        machineEntry({
          accounts: {
            claude: [
              {
                id: 'a',
                label: 'main',
                isDefault: true,
                removable: false,
                usage: { fiveHour: { utilization: 42.4 }, sevenDay: { utilization: 10 } },
              },
              { id: 'b', label: 'spare', isDefault: false, removable: true },
              { id: 'c', label: 'old', isDefault: false, removable: true, loggedOut: true },
            ],
          },
        }),
        machineEntry({ id: 'far', name: 'Far', online: false }),
      ],
    }),
    'en',
    NOW,
  )
  expect(several.html).toContain('🖥 Box · online\nAccounts:\n• main · session 42% · weekly 10%\n• spare · quota unavailable\n• old · not signed in')
  expect(several.html).toContain('🖥 Far · offline')
  expect(several.html.split('Accounts:')).toHaveLength(2)
})

test('the keyboard ends with the mode toggle, the next mirror level and the sync toggle when sync is set', () => {
  const plain = texts(renderDashboard(dashboardState({ mode: 'desk', mirror: 'text' }), 'en', NOW))
  expect(plain.at(-1)).toEqual(['📱 Switch to away mode', '📋 Switch to summary'])
  const view = renderDashboard(dashboardState({ mode: 'away', mirror: 'full', sync: true }), 'en', NOW)
  const rows = texts(view)
  expect(rows.at(-2)).toEqual(['🏠 Switch to desk mode', '💬 Switch to replies only'])
  expect(rows.at(-1)).toEqual(['🔄 Sync: On'])
  expect(view.rows.at(-2)?.map((button) => button.data)).toEqual(['m:desk', 'l:text'])
  expect(view.rows.at(-1)?.[0]?.data).toBe('y:off')
})

test('new session, resume and add repo rows come after the sessions', () => {
  const view = renderDashboard(dashboardState({ sessions: [sessionEntry(1)], machines: [machineEntry()] }), 'en', NOW)
  expect(texts(view).slice(1, 3)).toEqual([['➕ New session', '⏪ Resume'], ['➕ Add repo']])
  expect(view.rows[1]?.map((button) => button.data)).toEqual(['w:new', 'w:res'])
  expect(view.rows[2]?.[0]?.data).toBe('w:repo')
})

test('add repo is hidden when no machine is online', () => {
  const view = renderDashboard(dashboardState({ machines: [machineEntry({ online: false })] }), 'en', NOW)
  expect(texts(view).flat()).not.toContain('➕ Add repo')
})

test('account rows: remove for non default accounts and add per machine, named by machine only when there are several', () => {
  const accounts = {
    claude: [
      { id: 'a', label: 'main', isDefault: true, removable: false },
      { id: 'b', label: 'spare', isDefault: false, removable: true },
    ],
  }
  const single = renderDashboard(dashboardState({ machines: [machineEntry({ accounts })] }), 'en', NOW)
  expect(texts(single).flat()).toContain('🗑 Remove spare')
  expect(texts(single).flat()).toContain('➕ Add account')
  const remove = single.rows.flat().find((button) => button.text === '🗑 Remove spare')
  expect(remove?.action).toEqual({ type: 'account.remove', machineId: 'box', provider: 'claude', accountId: 'b', confirm: false })
  const add = single.rows.flat().find((button) => button.text === '➕ Add account')
  expect(add?.action).toEqual({ type: 'account.loginStart', machineId: 'box', provider: 'claude' })
  const several = renderDashboard(dashboardState({ machines: [machineEntry({ accounts }), machineEntry({ id: 'far', name: 'Far', accounts })] }), 'en', NOW)
  expect(texts(several).flat()).toContain('➕ Add account · Far')
  expect(texts(several).flat()).toContain('🗑 Remove spare · Far')
})

test('a very long dashboard is cut to fit one Telegram message', () => {
  const sessions = Array.from({ length: 200 }, (_, n) => sessionEntry(n + 1, { title: `Session with a long title number ${String(n)}`, account: 'work' }))
  const view = renderDashboard(dashboardState({ sessions }), 'en', NOW)
  expect(view.html.length).toBeLessThanOrEqual(4096)
  expect(view.html.startsWith('🎛 Control\nMode:')).toBe(true)
})

test('short keys: data stays within 64 bytes, equal actions share a key and keys resolve back to the action', async () => {
  const keys = createShortKeys(fakeCore().ctx.kv)
  const action = { type: 'session.start' as const, machineId: 'box', cwd: `/${'x'.repeat(400)}` }
  const keyboard = keys.keyboard([
    [{ text: 'a', action }],
    [
      { text: 'b', action },
      { text: 'c', data: 'w:new' },
    ],
  ])
  const datas = keyboard.flat().map((button) => ('data' in button ? button.data : ''))
  expect(datas[0]?.startsWith('d:')).toBe(true)
  expect(datas[0]).toBe(datas[1])
  expect(datas[2]).toBe('w:new')
  for (const data of datas) expect(new TextEncoder().encode(data).length).toBeLessThanOrEqual(64)
  expect(await keys.resolve(String(datas[0]).slice(2))).toEqual(action)
  expect(await keys.resolve('nope')).toBeUndefined()
})

const GEMINI_PROVIDER = { id: 'gemini', label: 'Gemini', capabilities: { ...CAPABILITIES, accounts: false, login: true } }
const geminiUsage = { limits: [{ id: 'g', label: 'Gemini Models', window: 'weekly' as const, utilization: 99.54 }] }

test('a gemini account line carries the provider and its limit', () => {
  const machine = machineEntry({
    accounts: {
      claude: [{ id: 'a', label: 'main', isDefault: true, removable: false }],
      gemini: [{ id: 'default', label: 'a@example.com', isDefault: true, removable: false, loggedIn: true, usage: geminiUsage }],
    },
    providers: [CLAUDE_PROVIDER, GEMINI_PROVIDER],
  })
  const view = renderDashboard(dashboardState({ machines: [machine] }), 'tr', NOW)
  expect(view.html).toContain('• Gemini · a@example.com · Gemini Models haftalık bitti')
  expect(view.html).toContain('• Claude · main · kota okunamadı')
})

test('a signed in gemini account without usage says so and a logged out one gets a login button', () => {
  const signedIn = machineEntry({
    accounts: { gemini: [{ id: 'default', label: 'default', isDefault: true, removable: false, loggedIn: true }] },
    providers: [GEMINI_PROVIDER],
  })
  expect(renderDashboard(dashboardState({ machines: [signedIn] }), 'en', NOW).html).toContain('• default · signed in')
  const out = machineEntry({
    accounts: { gemini: [{ id: 'default', label: 'default', isDefault: true, removable: false, loggedOut: true }] },
    providers: [GEMINI_PROVIDER],
  })
  const view = renderDashboard(dashboardState({ machines: [out] }), 'tr', NOW)
  expect(view.html).toContain('• default · giriş yapılmamış')
  expect(view.rows.flat().find((button) => button.action?.type === 'provider.login')?.action).toEqual({
    type: 'provider.login',
    machineId: 'box',
    provider: 'gemini',
  })
  expect(
    texts(view)
      .flat()
      .some((text) => text.includes('Add account') || text.includes('Hesap ekle')),
  ).toBe(false)
})

const GEMINI_ACCOUNTS = { ...GEMINI_PROVIDER, capabilities: { ...CAPABILITIES, accounts: true, login: true } }
const geminiTwoAccounts = (second: Record<string, unknown> = {}) =>
  dashboardState({
    machines: [
      machineEntry({
        accounts: {
          gemini: [
            { id: 'default', label: 'a@example.com', isDefault: true, removable: false, loggedIn: true },
            { id: 'e5f6a7b8', label: 'b@example.com', isDefault: false, removable: true, loggedIn: true, ...second },
          ],
        },
        providers: [GEMINI_ACCOUNTS],
      }),
    ],
  })

test('gemini add and remove buttons', () => {
  const actions = renderDashboard(geminiTwoAccounts(), 'en', NOW)
    .rows.flat()
    .map((button) => button.action)
  expect(actions).toContainEqual({ type: 'provider.login', machineId: 'box', provider: 'gemini', add: true })
  expect(actions).toContainEqual({ type: 'account.remove', machineId: 'box', provider: 'gemini', accountId: 'e5f6a7b8', confirm: false })
  expect(actions.some((action) => action?.type === 'account.loginStart')).toBe(false)
})

test('a logged out non default gemini account logs that account in', () => {
  const actions = renderDashboard(geminiTwoAccounts({ loggedIn: undefined, loggedOut: true }), 'en', NOW)
    .rows.flat()
    .map((button) => button.action)
  expect(actions).toContainEqual({ type: 'provider.login', machineId: 'box', provider: 'gemini', accountId: 'e5f6a7b8' })
})

test('the add account button names the provider by its label and not its id', () => {
  const machine = machineEntry({
    accounts: {
      claude: [{ id: 'a', label: 'main', isDefault: true, removable: false }],
      gemini: [{ id: 'default', label: 'a@example.com', isDefault: true, removable: false, loggedIn: true }],
    },
    providers: [CLAUDE_PROVIDER, GEMINI_ACCOUNTS],
  })
  const view = renderDashboard(dashboardState({ machines: [machine] }), 'en', NOW)
  const adds = texts(view)
    .flat()
    .filter((text) => text.includes('Add account'))
  expect(adds).toContain('➕ Add account · Gemini')
  expect(adds.some((text) => text.includes('gemini'))).toBe(false)
})
