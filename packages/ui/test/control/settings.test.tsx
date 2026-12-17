import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { en, setUiLocale, tr } from '@scherff/client'
import { must } from '../list/support'
import { controlRig as baseRig, dashboard, flush } from './support'

const controlRig = (options: Parameters<typeof baseRig>[0] = {}) => baseRig({ section: 'settings', ...options })

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const part = (rig: Awaited<ReturnType<typeof controlRig>>, id: string, which: 'label' | 'action'): string | undefined =>
  rig.one(id).querySelector(`[data-testid=setting-${which}]`)?.textContent

const css = (el: Element | null | undefined) => getComputedStyle(must(el))

test('the settings bar offers mode, mirror, sync, language, sign out and sign out everywhere with the catalog labels', async () => {
  const rig = await controlRig({ dashboard: dashboard({ sync: true }) })
  expect(part(rig, 'setting-mode', 'label')).toBe(en['control.mode_desk'])
  expect(part(rig, 'setting-mode', 'action')).toBe(en['control.to_away'])
  expect(part(rig, 'setting-mirror', 'label')).toBe(en['control.mirror_summary'])
  expect(part(rig, 'setting-mirror', 'action')).toBe(en['control.to_full'])
  expect(part(rig, 'setting-sync', 'action')).toBe(en['control.sync_on'])
  expect(rig.one('setting-sync').querySelector('[data-testid=setting-label]')).toBeNull()
  expect(part(rig, 'setting-language', 'label')).toBe(en['control.language'])
  expect(part(rig, 'setting-language', 'action')).toBe('Türkçe')
  expect(part(rig, 'ctl-logout', 'action')).toBe(en['control.logout'])
  expect(part(rig, 'ctl-logout-all', 'action')).toBe(en['control.logout_all'])
  expect(rig.one('setting-mode').getAttribute('data-kind')).toBe('mode')
  expect(rig.one('ctl-logout').getAttribute('data-kind')).toBe('logout')
  expect(rig.one('ctl-logout-all').getAttribute('data-kind')).toBe('logout-all')
})

test('every mirror level and mode names itself and the next step, and the sync switch reads off when it is off', async () => {
  for (const [mirror, label, to] of [
    ['text', 'control.mirror_text', 'control.to_summary'],
    ['summary', 'control.mirror_summary', 'control.to_full'],
    ['full', 'control.mirror_full', 'control.to_text'],
  ] as const) {
    const rig = await controlRig({ dashboard: dashboard({ mirror }) })
    expect(part(rig, 'setting-mirror', 'label')).toBe(en[label])
    expect(part(rig, 'setting-mirror', 'action')).toBe(en[to])
    cleanup()
  }
  const away = await controlRig({ dashboard: dashboard({ mode: 'away' }) })
  expect(part(away, 'setting-mode', 'label')).toBe(en['control.mode_away'])
  expect(part(away, 'setting-mode', 'action')).toBe(en['control.to_desk'])
  cleanup()
  const off = await controlRig({ dashboard: dashboard({ sync: false }) })
  expect(part(off, 'setting-sync', 'action')).toBe(en['control.sync_off'])
})

test('the labels follow the Turkish catalog and the language button then offers English', async () => {
  const rig = await controlRig({ locale: 'tr' })
  expect(part(rig, 'setting-mode', 'label')).toBe(tr['control.mode_desk'])
  expect(part(rig, 'setting-mode', 'action')).toBe(tr['control.to_away'])
  expect(part(rig, 'setting-mirror', 'action')).toBe(tr['control.to_full'])
  expect(part(rig, 'setting-language', 'action')).toBe('English')
  expect(part(rig, 'ctl-logout', 'action')).toBe(tr['control.logout'])
})

test('the language is saved on the hub before it changes here', async () => {
  const rig = await controlRig()
  const seen: string[] = []
  rig.fake.on('POST', 'prefs', (call) => {
    seen.push(`prefs ${rig.state.locale}`)
    return { body: { liveOnly: false, liveOnlyFolders: {}, pinned: [], ...(call.body as object) } }
  })
  rig.press('setting-language')
  await flush()
  expect(seen).toEqual(['prefs en'])
  expect(rig.state.locale).toBe('tr')
})

test('a refused language save keeps the language and shows the action failed toast', async () => {
  const rig = await controlRig()
  rig.fake.on('POST', 'prefs', () => ({ status: 500, body: { code: 'oops' } }))
  rig.press('setting-language')
  await flush()
  expect(rig.state.locale).toBe('en')
  expect(rig.toasts).toEqual([en['chat.action_failed']])
})

test('signing out leaves for the login page and a refusal shows the action failed toast without leaving', async () => {
  const rig = await controlRig()
  rig.fake.on('POST', 'logout', () => ({ status: 500, body: { code: 'oops' } }))
  rig.press('ctl-logout')
  await flush()
  expect(rig.left()).toBe(0)
  expect(rig.toasts).toEqual([en['chat.action_failed']])
  rig.fake.on('POST', 'logout-all', () => ({ status: 500, body: { code: 'oops' } }))
  rig.press('ctl-logout-all')
  await flush()
  expect(rig.left()).toBe(0)
  expect(rig.toasts).toEqual([en['chat.action_failed'], en['chat.action_failed']])
})

test('a setting button is a column with a dim 12 px label over a 14 px action in a rounded field', async () => {
  const rig = await controlRig()
  const button = css(rig.one('setting-mode'))
  expect([button.flexDirection, button.borderRadius, button.paddingTop, button.paddingLeft, button.backgroundColor]).toEqual([
    'column',
    '12px',
    '8px',
    '14px',
    css(rig.one('setting-mirror')).backgroundColor,
  ])
  const label = css(rig.one('setting-mode').querySelector('[data-testid=setting-label]'))
  expect([label.fontSize, label.color]).toEqual(['12px', 'rgba(170, 170, 170, 1.00)'])
  expect(css(rig.one('setting-mode').querySelector('[data-testid=setting-action]')).fontSize).toBe('14px')
})

test('a successful sign out tells the host before leaving', async () => {
  const rig = await controlRig()
  const order: string[] = []
  rig.host.onLoggedOut = () => {
    order.push(`host ${String(rig.left())}`)
  }
  rig.press('ctl-logout')
  await flush()
  expect(order).toEqual(['host 0'])
  expect(rig.left()).toBe(1)
})

test('the update button exists only when the host can check for updates and reports the outcome in a toast', async () => {
  const without = await controlRig()
  expect(without.all('setting-update')).toHaveLength(0)
  cleanup()
  const answers: ('ready' | 'current' | 'app')[] = ['current', 'ready', 'app']
  const rig = await controlRig({ host: { checkForUpdates: () => Promise.resolve(answers.shift() ?? 'current') } })
  expect(part(rig, 'setting-update', 'action')).toBe(en['control.update_check'])
  rig.press('setting-update')
  await flush()
  rig.press('setting-update')
  await flush()
  rig.press('setting-update')
  await flush()
  expect(rig.toasts).toEqual([en['control.update_current'], en['control.update_ready'], en['control.update_app']])
})

test('the update button shows the app version the host reports', async () => {
  const rig = await controlRig({ host: { checkForUpdates: () => Promise.resolve('current'), appVersion: '0.1.0 (12)' } })
  expect(part(rig, 'setting-update', 'label')).toBe('0.1.0 (12)')
})

test('a failed update check shows the reason in a toast', async () => {
  const rig = await controlRig({ host: { checkForUpdates: () => Promise.reject(new Error('offline')) } })
  rig.press('setting-update')
  await flush()
  expect(rig.toasts).toEqual([en['control.update_failed'].replace('{reason}', 'offline')])
})
