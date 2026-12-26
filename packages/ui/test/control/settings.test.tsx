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

type Rig = Awaited<ReturnType<typeof controlRig>>

const choices = (rig: Rig, id: string): HTMLElement[] => [...rig.one(id).querySelectorAll<HTMLElement>('[data-testid=choice]')]
const picked = (rig: Rig, id: string): string | undefined => choices(rig, id).find((node) => node.getAttribute('data-on') === 'true')?.textContent
const choose = (rig: Rig, id: string, value: string): void => {
  rig.press(must(choices(rig, id).find((node) => node.getAttribute('data-id') === value)))
}

test('every setting shows its choices and the current one', async () => {
  const rig = await controlRig({ dashboard: dashboard({ sync: true }) })
  expect(choices(rig, 'setting-mode').map((node) => node.textContent)).toEqual([en['control.mode_desk'], en['control.mode_away']])
  expect(choices(rig, 'setting-mirror').map((node) => node.textContent)).toEqual([
    en['control.mirror_text'],
    en['control.mirror_summary'],
    en['control.mirror_full'],
  ])
  expect([picked(rig, 'setting-mode'), picked(rig, 'setting-mirror'), picked(rig, 'setting-language')]).toEqual([
    en['control.mode_desk'],
    en['control.mirror_summary'],
    'English',
  ])
  expect(rig.text('setting-sync')).toBe(en['control.sync'])
  expect(rig.one('setting-sync').getAttribute('aria-checked')).toBe('true')
  expect(rig.text('ctl-logout')).toBe(en['control.logout'])
  expect(rig.text('ctl-logout-all')).toBe(en['control.logout_all'])
})

test('any mirror level can be picked directly and the current one sends nothing', async () => {
  const rig = await controlRig({ dashboard: dashboard({ mirror: 'summary' }) })
  choose(rig, 'setting-mirror', 'summary')
  choose(rig, 'setting-mirror', 'text')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'settings.mirror', level: 'text' }])
})

test('the sync switch is off when it is off', async () => {
  const off = await controlRig({ dashboard: dashboard({ sync: false }) })
  expect(off.one('setting-sync').getAttribute('aria-checked')).toBe('false')
})

test('the labels follow the Turkish catalog', async () => {
  const rig = await controlRig({ locale: 'tr' })
  expect(picked(rig, 'setting-mode')).toBe(tr['control.mode_desk'])
  expect(picked(rig, 'setting-language')).toBe('Türkçe')
  expect(rig.text('ctl-logout')).toBe(tr['control.logout'])
})

test('the language is saved on the hub before it changes here', async () => {
  const rig = await controlRig()
  const seen: string[] = []
  rig.fake.on('POST', 'prefs', (call) => {
    seen.push(`prefs ${rig.state.locale}`)
    return { body: { liveOnly: false, liveOnlyFolders: {}, pinned: [], ...(call.body as object) } }
  })
  choose(rig, 'setting-language', 'tr')
  await flush()
  expect(seen).toEqual(['prefs en'])
  expect(rig.state.locale).toBe('tr')
})

test('a refused language save keeps the language and shows the action failed toast', async () => {
  const rig = await controlRig()
  rig.fake.on('POST', 'prefs', () => ({ status: 500, body: { code: 'oops' } }))
  choose(rig, 'setting-language', 'tr')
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
  expect(rig.text('setting-update')).toBe(en['control.update_check'])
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
  expect(rig.text('row-note')).toBe('0.1.0 (12)')
})

test('a failed update check shows the reason in a toast', async () => {
  const rig = await controlRig({ host: { checkForUpdates: () => Promise.reject(new Error('offline')) } })
  rig.press('setting-update')
  await flush()
  expect(rig.toasts).toEqual([en['control.update_failed'].replace('{reason}', 'offline')])
})
