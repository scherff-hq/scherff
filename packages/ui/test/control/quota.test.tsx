import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup } from '@testing-library/react'
import { applyEvent, en, setUiLocale, tr } from '@scherff/client'
import { controlRig as baseRig, dashboard, machines } from './support'
import type { ControlRig } from './support'

const controlRig = (options: Parameters<typeof baseRig>[0] = {}) => baseRig({ section: 'quota', ...options })

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const dotLevel = (rig: ControlRig): string | null => rig.one('qdot').getAttribute('data-state')

function updateQuota(rig: ControlRig, quota: ReturnType<typeof dashboard>['quota']): void {
  rig.update(() => {
    applyEvent(rig.state, { type: 'dashboard.updated', seq: 5, state: dashboard({ quota }) } as never)
  })
}

test('the control button carries a quota dot that follows the level the core reports', async () => {
  const rig = await controlRig({ open: false })
  expect(dotLevel(rig)).toBe('warn')
  updateQuota(rig, { claude: { level: 'critical', max: 97 } })
  expect(dotLevel(rig)).toBe('critical')
  updateQuota(rig, { claude: { level: 'ok', max: 12 } })
  expect(dotLevel(rig)).toBe('ok')
})

test('the worst level across providers wins and the title names its percent', async () => {
  const rig = await controlRig({ open: false })
  updateQuota(rig, { claude: { level: 'warn', max: 80 }, gemini: { level: 'critical', max: 95 }, codex: { level: 'ok', max: 10 } })
  expect(dotLevel(rig)).toBe('critical')
  expect(rig.one('ctl-open').getAttribute('aria-label')).toBe(en['control.quota_title'].replace('{max}', '95'))
  expect(rig.view.queryAllByTitle(en['control.quota_title'].replace('{max}', '95')).length).toBeGreaterThan(0)
})

test('with healthy quota the title is the plain opener and there is no providers case', async () => {
  const rig = await controlRig({ open: false })
  updateQuota(rig, {})
  expect(dotLevel(rig)).toBe('ok')
  expect(rig.one('ctl-open').getAttribute('aria-label')).toBe(en['control.open'])
})

test('the quota title is in both catalogs', () => {
  expect(tr['control.quota_title']).toContain('{max}')
})

const SKELETON = (rig: ControlRig): HTMLElement[] =>
  [...(rig.by('account', 'id', 'a2')?.querySelectorAll('[data-testid=usage-bar][data-pending=true]') ?? [])] as HTMLElement[]
const MISSING = (rig: ControlRig, id = 'a2'): HTMLElement[] =>
  [...(rig.by('account', 'id', id)?.querySelectorAll('[data-testid=quota-missing]') ?? [])] as HTMLElement[]
const PENDING_B1 = (rig: ControlRig): HTMLElement[] =>
  [...(rig.by('account', 'id', 'b1')?.querySelectorAll('[data-testid=usage-bar][data-pending=true]') ?? [])] as HTMLElement[]

function withUsage(): ReturnType<typeof machines> {
  const next = machines()
  const claude = next[0]?.accounts.claude
  const second = claude?.[1]
  if (claude === undefined || second === undefined) throw new Error('missing')
  claude[1] = { ...second, usage: { fiveHour: { utilization: 10 }, sevenDay: { utilization: 20 } } }
  return next
}

function withoutAccount(): ReturnType<typeof machines> {
  const next = machines()
  const claude = next[0]?.accounts.claude
  if (claude === undefined) throw new Error('missing')
  claude.splice(1, 1)
  return next
}

function update(rig: ControlRig, next: ReturnType<typeof machines>): void {
  rig.update(() => {
    applyEvent(rig.state, { type: 'dashboard.updated', seq: 9, at: 1, state: dashboard({ machines: next }) })
  })
}

function fire(rig: ControlRig): void {
  act(() => {
    rig.timers.fire()
  })
}

test('the wait for a missing quota is the configured one and starts when the skeleton first appears', async () => {
  const rig = await controlRig({ quotaWaitMs: 45_000 })
  update(rig, machines())
  expect(rig.timers.delays).toEqual([45_000, 45_000])
})

test('a quota still missing after the wait replaces the skeleton with one short line', async () => {
  const rig = await controlRig()
  expect(SKELETON(rig).length).toBe(2)
  expect(MISSING(rig).length).toBe(0)
  fire(rig)
  expect(SKELETON(rig).length).toBe(0)
  expect(MISSING(rig)[0]?.textContent).toBe('Quota unavailable')
  expect(PENDING_B1(rig).length).toBe(2)
  fire(rig)
  expect(MISSING(rig, 'b1').length).toBe(1)
})

test('an account the agent already probed without usage shows the line at once and starts no wait', async () => {
  const next = machines()
  const claude = next[0]?.accounts.claude
  const second = claude?.[1]
  if (claude === undefined || second === undefined) throw new Error('missing')
  claude[1] = { ...second, usageMissing: true }
  const rig = await controlRig()
  update(rig, next)
  expect(SKELETON(rig).length).toBe(0)
  expect(MISSING(rig)[0]?.textContent).toBe('Quota unavailable')
  expect(PENDING_B1(rig).length).toBe(2)
})

test('the line follows the panel language', async () => {
  const rig = await controlRig({ locale: 'tr' })
  fire(rig)
  expect(MISSING(rig)[0]?.textContent).toBe('Kota bilgisi alınamadı')
})

test('the bars show normally when the quota arrives after the line, and again after the skeleton', async () => {
  const rig = await controlRig()
  update(rig, withUsage())
  expect(SKELETON(rig).length).toBe(0)
  const bar = (target: ControlRig, kind: string): HTMLElement | undefined =>
    [...(target.by('account', 'id', 'a2')?.querySelectorAll('[data-testid=usage-bar]') ?? [])].find((node) => node.getAttribute('data-kind') === kind) as
      HTMLElement | undefined
  expect(bar(rig, 'session')?.querySelector('[data-testid=usage-percent]')?.textContent).toBe('10%')
  cleanup()
  const late = await controlRig()
  fire(late)
  update(late, withUsage())
  expect(MISSING(late).length).toBe(0)
  expect(bar(late, 'weekly')?.querySelector('[data-testid=usage-percent]')?.textContent).toBe('20%')
})

test('repainting without a change does not restart the wait', async () => {
  const rig = await controlRig()
  const before = rig.timers.delays.length
  update(rig, machines())
  expect(rig.timers.delays.length).toBe(before)
})

test('an account that disappears or logs out starts a fresh wait when it comes back', async () => {
  const rig = await controlRig()
  fire(rig)
  expect(MISSING(rig).length).toBe(1)
  update(rig, withoutAccount())
  update(rig, machines())
  expect(MISSING(rig).length).toBe(0)
  expect(SKELETON(rig).length).toBe(2)
  const out = machines()
  const claude = out[0]?.accounts.claude
  const second = claude?.[1]
  if (claude === undefined || second === undefined) throw new Error('missing')
  claude[1] = { ...second, loggedOut: true }
  update(rig, out)
  expect(SKELETON(rig).length + MISSING(rig).length).toBe(0)
  update(rig, machines())
  expect(SKELETON(rig).length).toBe(2)
})

test('a wait that was cancelled does not replace the skeleton later', async () => {
  const rig = await controlRig()
  update(rig, withUsage())
  fire(rig)
  expect(MISSING(rig).length).toBe(0)
})
