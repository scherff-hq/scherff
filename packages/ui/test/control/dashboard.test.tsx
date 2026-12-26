import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, fireEvent } from '@testing-library/react'
import { contextLine, formatCost, t } from '@scherff/sdk/browser'
import { en, setUiLocale, tr } from '@scherff/client'
import { controlRig, dashboard, flush, session, ulid, openMore } from './support'
import { chip } from '../flows/support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

test('the control button opens the santral over the current conversation without leaving it', async () => {
  const rig = await controlRig({ open: false })
  rig.update(() => {
    rig.state.current = ulid(1)
  })
  rig.press('ctl-open')
  expect(rig.state.current).toBe(ulid(1))
  expect(rig.view.container.querySelectorAll('[data-testid=santral] [data-testid=control]').length).toBe(1)
  expect(rig.one('ctl-open').getAttribute('aria-pressed')).toBe('true')
  rig.press('ctl-open')
  expect(rig.all('santral').length).toBe(0)
  expect(rig.one('ctl-open').getAttribute('aria-pressed')).toBe('false')
})

test('clicking the empty backdrop closes the santral and clicking inside keeps it', async () => {
  const rig = await controlRig()
  rig.press('sheet')
  act(() => {
    fireEvent.mouseDown(rig.one('sheet'))
  })
  expect(rig.all('santral').length).toBe(1)
  rig.press('santral-backdrop')
  expect(rig.all('santral').length).toBe(1)
  act(() => {
    fireEvent.mouseDown(rig.one('santral-backdrop'))
  })
  expect(rig.all('santral').length).toBe(0)
})

test('the backdrop closes the santral on mouse down like the old panel and returns focus to the open button', async () => {
  const rig = await controlRig()
  act(() => {
    fireEvent.mouseDown(rig.one('santral-backdrop'))
  })
  expect(rig.all('santral').length).toBe(0)
  expect(document.activeElement).toBe(rig.one('ctl-open'))
})

test('choosing a session in the santral leaves it for that conversation', async () => {
  const rig = await controlRig({ section: 'sessions' })
  rig.press('session')
  expect(rig.state.current).toBe(ulid(1))
  expect(rig.all('santral').length).toBe(0)
})

test('the dashboard shows quota, sessions with their catalog labelled actions and machines with usage bars', async () => {
  const rig = await controlRig({ section: 'sessions' })
  const row = rig.by('session', 'id', ulid(1))
  if (row === undefined) throw new Error('no session row')
  expect(row.querySelector('[data-testid=session-title]')?.textContent).toBe('Conversation 1')
  openMore(rig, rig.one('session-row'))
  expect(rig.one('session-close').textContent).toBe(t('en', 'button_stop'))
  await rig.show('quota')
  const main = rig.by('account', 'id', 'a1')
  const bars = [...(main?.querySelectorAll('[data-testid=usage-bar]') ?? [])]
  const session1 = bars.find((bar) => bar.getAttribute('data-kind') === 'session')
  const weekly = bars.find((bar) => bar.getAttribute('data-kind') === 'weekly')
  expect(session1?.querySelector('[data-testid=usage-percent]')?.textContent).toBe('42%')
  expect(weekly?.getAttribute('data-percent')).toBe('7')
  expect(weekly?.textContent).toContain(en['control.usage_weekly'])
  expect(rig.by('machine', 'id', 'm3')?.querySelector('[data-testid=machine-state]')?.textContent).toBe(en['control.offline'])
})

test('closing a session asks inside the santral and only the confirmation sends the close', async () => {
  const rig = await controlRig({ section: 'sessions' })
  openMore(rig, rig.one('session-row'))
  rig.press('session-close')
  await flush()
  expect(rig.intents()).toEqual([])
  expect(rig.text('close-confirm-text')).toBe(t('en', 'close_confirm'))
  rig.press('close-confirm-yes')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'session.close', conversationId: ulid(1), confirm: true }])
})

test('the inline close question can be cancelled and a busy session says so', async () => {
  const rig = await controlRig({ section: 'sessions', dashboard: dashboard({ sessions: [session(1, { status: 'busy' })] }) })
  openMore(rig, rig.one('session-row'))
  rig.press('session-close')
  expect(rig.text('close-confirm-text')).toBe(t('en', 'close_confirm_busy'))
  rig.press('close-confirm-cancel')
  expect(rig.all('close-confirm').length).toBe(0)
  expect(rig.all('session-close').length).toBe(1)
  expect(rig.intents()).toEqual([])
})

test('a refusal of the confirmed close is shown from the catalog', async () => {
  const rig = await controlRig({ section: 'sessions' })
  openMore(rig, rig.one('session-row'))
  rig.press('session-close')
  rig.result.value = { ok: false, code: 'offline' }
  rig.press('close-confirm-yes')
  await flush()
  expect(rig.toasts).toEqual([t('en', 'offline')])
})

test('mode, mirror and sync send the picked value', async () => {
  const rig = await controlRig({ section: 'settings' })
  chip(rig, 'setting-mode', 'away')
  chip(rig, 'setting-mirror', 'full')
  rig.press('setting-sync')
  await flush()
  expect(rig.intents()).toEqual([
    { type: 'settings.mode', mode: 'away' },
    { type: 'settings.mirror', level: 'full' },
    { type: 'settings.sync', on: true },
  ])
})

test('the sync switch is absent when the hub has no sync configured', async () => {
  const base = dashboard()
  const rig = await controlRig({
    dashboard: { mode: base.mode, mirror: base.mirror, sessions: base.sessions, machines: base.machines, quota: base.quota, plugins: [], alarms: [], jobs: [] },
  })
  expect(rig.all('setting-sync').length).toBe(0)
})

test('a dashboard update repaints the open view', async () => {
  const rig = await controlRig({ section: 'sessions' })
  rig.update(() => {
    rig.state.dashboard = dashboard({ sessions: [session(1), session(3, { title: 'Third' })] })
    for (const listener of rig.state.listeners) listener()
  })
  expect(rig.all('session').length).toBe(2)
})

test('the language switch saves the locale and the view follows it', async () => {
  const rig = await controlRig({ section: 'settings' })
  chip(rig, 'setting-language', 'tr')
  await flush()
  expect(rig.calls('prefs').map((call) => call.body)).toEqual([{ locale: 'tr' }])
  expect(rig.state.locale).toBe('tr')
  expect(rig.text('setting-mode')).toContain(tr['control.mode_desk'])
})

test('sign out everywhere posts logout-all and returns to the login page', async () => {
  const rig = await controlRig({ section: 'settings' })
  rig.press('ctl-logout-all')
  await flush()
  expect(rig.calls('logout-all').length).toBe(1)
  expect(rig.left()).toBe(1)
  rig.press('ctl-logout')
  await flush()
  expect(rig.calls('logout').length).toBe(1)
  expect(rig.left()).toBe(2)
})

test('opening the sessions card shows the first screen of rows at once without a request and the rest right after', async () => {
  const sessions = Array.from({ length: 40 }, (_, at) => session(10 + at))
  const rig = await controlRig({ dashboard: dashboard({ sessions }) })
  const calls = rig.fake.calls.length
  const card = rig.all('santral-card').find((node) => node.getAttribute('data-view') === 'sessions')
  if (card === undefined) throw new Error('no sessions card')
  rig.press(card)
  expect(rig.one('sessions')).toBeTruthy()
  expect(rig.all('session').length).toBe(8)
  expect(rig.fake.calls.length).toBe(calls)
  await flush()
  expect(rig.all('session').length).toBe(40)
})

test('a session row shows how full its context is and keeps the tokens and the cost behind more', async () => {
  const entry = session(1, { context: { used: 170000, limit: 200000 }, cost: { usd: 1.234, tokens: 5000 } })
  const rig = await controlRig({ dashboard: dashboard({ sessions: [entry] }), section: 'sessions' })
  expect(rig.text('session-context')).toBe('85%')
  expect(rig.all('session-cost').length).toBe(0)
  openMore(rig, rig.one('session-row'))
  expect(rig.text('session-context-line')).toBe(contextLine(170000, 200000, 'en'))
  expect(rig.text('session-cost')).toBe(formatCost({ usd: 1.234, tokens: 5000 }, 'en'))
})

test('only a session that is not idle names its state', async () => {
  const rig = await controlRig({ dashboard: dashboard({ sessions: [session(1), session(2, { status: 'busy' })] }), section: 'sessions' })
  expect(rig.all('session-status').length).toBe(1)
})

test('a session without cost shows no cost line', async () => {
  const rig = await controlRig({ section: 'sessions' })
  openMore(rig, rig.one('session-row'))
  expect(rig.all('session-cost').length).toBe(0)
})
