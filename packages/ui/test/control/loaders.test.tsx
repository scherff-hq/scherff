import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup } from '@testing-library/react'
import { PAST_LIMIT } from '../../src/flows/ResumeSession'
import { applyEvent, setUiLocale } from '@scherff/client'
import { controlRig as baseRig, dashboard, flush, machines, openMore } from './support'
import { chip } from '../flows/support'

const controlRig = (options: Parameters<typeof baseRig>[0] = {}) => baseRig({ section: 'quota', ...options })

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const bars = (el: HTMLElement | undefined): HTMLElement[] => [...(el?.querySelectorAll('[data-testid=usage-bar]') ?? [])] as HTMLElement[]

test('before the dashboard state arrives the Santral shows dashboard card skeletons, then the real cards replace them', async () => {
  const rig = await baseRig({ dashboard: undefined })
  expect(rig.all('dashboard-skeleton').length).toBe(1)
  expect(rig.all('skeleton-section').length).toBeGreaterThan(1)
  expect(rig.all('skeleton-title').length).toBeGreaterThan(1)
  rig.update(() => {
    applyEvent(rig.state, { type: 'dashboard.updated', seq: 9, at: 1, state: dashboard() })
  })
  expect(rig.all('dashboard-skeleton').length).toBe(0)
  await rig.show('quota')
  expect(rig.all('account').length).toBe(4)
  await flush()
})

test('an account whose quota has not arrived yet keeps its row and shows skeleton bars in the place of the numbers', async () => {
  const rig = await controlRig()
  const waiting = rig.by('account', 'id', 'a2')
  expect(waiting?.querySelector('[data-testid=account-label]')?.textContent).toBe('work@x')
  const found = bars(waiting)
  expect(found.map((bar) => bar.getAttribute('data-kind'))).toEqual(['session', 'weekly'])
  for (const bar of found) {
    expect(bar.getAttribute('data-pending')).toBe('true')
    expect(bar.children.length).toBeGreaterThan(0)
    expect(bar.querySelector('[data-testid=usage-percent]')).toBeNull()
  }
  expect(bars(rig.by('account', 'id', 'a1'))[0]?.getAttribute('data-pending')).toBeNull()
})

test('a logged out account, an offline machine and a provider without usage never show a pending quota', async () => {
  const noUsage = machines().map((machine) => ({
    ...machine,
    providers: machine.providers.map((entry) => ({ ...entry, capabilities: { ...entry.capabilities, usage: false } })),
  }))
  const rig = await controlRig({ dashboard: dashboard({ machines: noUsage }) })
  expect(rig.view.container.querySelectorAll('[data-pending=true]').length).toBe(0)
  cleanup()
  const loggedOut = await controlRig()
  expect(loggedOut.by('account', 'id', 'a3')?.querySelectorAll('[data-pending=true]').length).toBe(0)
})

test('the quota numbers replace the skeleton in the same row when they arrive', async () => {
  const rig = await controlRig()
  const before = rig.all('account').length
  const next = machines()
  const claude = next[0]?.accounts.claude
  const second = claude?.[1]
  if (claude === undefined || second === undefined) throw new Error('missing')
  claude[1] = { ...second, usage: { fiveHour: { utilization: 10 }, sevenDay: { utilization: 20 } } }
  rig.update(() => {
    applyEvent(rig.state, { type: 'dashboard.updated', seq: 9, at: 1, state: dashboard({ machines: next }) })
  })
  expect(rig.all('account').length).toBe(before)
  const session = bars(rig.by('account', 'id', 'a2')).find((bar) => bar.getAttribute('data-kind') === 'session')
  expect(session?.querySelector('[data-testid=usage-percent]')?.textContent).toBe('10%')
  expect(rig.by('account', 'id', 'a2')?.querySelectorAll('[data-pending=true]').length).toBe(0)
})

test('a session action and a setting are busy while their request is pending', async () => {
  const rig = await baseRig({ section: 'sessions' })
  const gate = rig.fake.hold('POST', 'intent')
  openMore(rig, rig.one('session-row'))
  rig.press('session-close')
  rig.press('close-confirm-yes')
  await flush()
  const action = rig.one('close-confirm-yes')
  expect(action.getAttribute('aria-disabled')).toBe('true')
  expect(action.querySelector('[data-testid=spinner]')).not.toBeNull()
  await rig.show('settings')
  chip(rig, 'setting-mode', 'away')
  await flush()
  expect(rig.one('setting-mode').getAttribute('aria-disabled')).toBe('true')
  gate.release()
  await flush()
  expect(rig.all('close-confirm-yes').length === 0 || rig.one('close-confirm-yes').getAttribute('aria-disabled') !== 'true').toBe(true)
})

test('the language setting is busy while the preference is saved', async () => {
  const rig = await baseRig({ section: 'settings' })
  const gate = rig.fake.hold('POST', 'prefs')
  chip(rig, 'setting-language', 'tr')
  await flush()
  expect(rig.one('setting-language').getAttribute('aria-disabled')).toBe('true')
  gate.release()
  await flush()
})

test('starting a session keeps the start button busy until the core accepts it', async () => {
  const rig = await baseRig()
  rig.press('ctl-new')
  await flush()
  const gate = rig.fake.hold('POST', 'intent')
  rig.press('ns-start')
  const start = rig.one('ns-start')
  expect(start.getAttribute('aria-disabled')).toBe('true')
  expect(start.querySelector('[data-testid=spinner]')).not.toBeNull()
  gate.release()
  await flush()
  expect(rig.all('newses').length).toBe(0)
})

test('resuming shows a choice skeleton while the past sessions load', async () => {
  const rig = await baseRig()
  rig.past.sessions = [{ sessionId: 's1', cwd: '/work/api', title: 'Old one', mtime: 5 }]
  const gate = rig.fake.hold('GET', `past-sessions?machine=m1&cwd=%2Fwork%2Fapi&provider=claude&limit=${String(PAST_LIMIT)}`)
  rig.press('ctl-resume')
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
  expect(rig.one('resumeses').querySelectorAll('[data-testid=skeleton-choice]').length).toBeGreaterThan(1)
  gate.release()
  await flush()
  expect(rig.one('resumeses').querySelectorAll('[data-testid=choice-skeleton]').length).toBe(0)
  expect(rig.all('resume-row').filter((row) => row.getAttribute('data-id') === 's1').length).toBe(1)
})
