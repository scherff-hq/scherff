import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup } from '@testing-library/react'
import { applyEvent, en, setUiLocale } from '@scherff/client'
import { conversation } from '../support'
import { chip, controlRig, dashboard, flush, key, machines, type } from './support'
import { session } from '../control/support'
import { must } from '../list/support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const PAST = [
  { sessionId: 's-1', cwd: '/work/api', title: 'Older work', mtime: 900_000 },
  { sessionId: 's-2', cwd: '/work/web', title: 'Newest work', mtime: 990_000 },
  { sessionId: 's-3', cwd: '/work/api', title: 'Login bug', mtime: 950_000 },
]

async function opened(): Promise<ControlRig> {
  const rig = await controlRig()
  rig.past.sessions = PAST
  rig.press('ctl-resume')
  await flush()
  return rig
}

const rows = (rig: ControlRig): HTMLElement[] => rig.all('resume-row')
const titles = (rig: ControlRig): (string | null)[] => rows(rig).map((el) => el.firstElementChild?.nextElementSibling?.textContent ?? null)
const chips = (rig: ControlRig, group: string): (string | null)[] =>
  [...rig.one(group).querySelectorAll('[data-testid=choice]')].map((node) => node.textContent)

test('the resume dialog lists past sessions of every folder newest first with folder and time', async () => {
  const rig = await opened()
  expect(chips(rig, 'rs-machine')).toEqual(['mac', 'pi'])
  expect(titles(rig)).toEqual(['Newest work', 'Login bug', 'Older work'])
  expect(rows(rig)[0]?.textContent).toContain('web')
  expect(rows(rig)[1]?.textContent).toContain('api')
  expect(
    rows(rig)
      .find((row) => row.getAttribute('data-on') === 'true')
      ?.getAttribute('data-id'),
  ).toBe('s-2')
})

test('typing filters the list by name or folder and enter resumes the highlighted match', async () => {
  const rig = await opened()
  type(rig, 'rs-search', 'login')
  expect(titles(rig)).toEqual(['Login bug'])
  type(rig, 'rs-search', 'api')
  expect(titles(rig)).toEqual(['Login bug', 'Older work'])
  key(rig, 'rs-search', 'ArrowDown')
  key(rig, 'rs-search', 'Enter')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'session.resumePast', machineId: 'm1', cwd: '/work/api', sessionId: 's-1', provider: 'claude', accountId: 'a2' }])
  expect(rig.all('resumeses').length).toBe(0)
})

test('clicking a row resumes it with the chosen account', async () => {
  const rig = await opened()
  chip(rig, 'rs-acct', 'a1')
  rig.press(must(rows(rig).find((row) => row.getAttribute('data-id') === 's-2')))
  await flush()
  expect(rig.intents()).toEqual([{ type: 'session.resumePast', machineId: 'm1', cwd: '/work/web', sessionId: 's-2', provider: 'claude', accountId: 'a1' }])
})

test('a session that is already live is opened instead of resumed', async () => {
  const rig = await controlRig()
  rig.past.sessions = PAST
  act(() => {
    applyEvent(rig.state, {
      type: 'conversation.opened',
      seq: 90,
      at: 1,
      conversation: conversation(40, { kind: 'session', sessionId: 's-2', status: 'open' }),
    })
  })
  rig.press('ctl-resume')
  await flush()
  expect(rig.all('resumeses').length).toBe(1)
  expect(rig.intents()).toEqual([])
})

test('a session whose machine is off is resumed instead of opened', async () => {
  const rig = await controlRig({ dashboard: dashboard({ sessions: [session(40, { status: 'ended', offline: true, actions: [] })] }) })
  rig.past.sessions = PAST
  act(() => {
    applyEvent(rig.state, {
      type: 'conversation.opened',
      seq: 90,
      at: 1,
      conversation: conversation(40, { kind: 'session', sessionId: 's-2', status: 'open' }),
    })
  })
  rig.press('ctl-resume')
  await flush()
  rig.press(must(rows(rig).find((row) => row.getAttribute('data-id') === 's-2')))
  await flush()
  expect(rig.intents()).toEqual([{ type: 'session.resumePast', machineId: 'm1', cwd: '/work/web', sessionId: 's-2', provider: 'claude', accountId: 'a2' }])
})

test('no match says so, escape and cancel close the dialog', async () => {
  const rig = await opened()
  type(rig, 'rs-search', 'zzz')
  expect(rig.one('rs-list').querySelector('[data-testid=nd-none]')?.textContent).toBe(en['resume.none'])
  key(rig, 'rs-search', 'Enter')
  await flush()
  expect(rig.intents()).toEqual([])
  key(rig, 'rs-search', 'Escape')
  expect(rig.all('resumeses').length).toBe(0)
  rig.press('ctl-resume')
  await flush()
  rig.press('rs-cancel')
  expect(rig.all('resumeses').length).toBe(0)
})

test('changing the machine loads that machine and its account', async () => {
  const rig = await opened()
  rig.past.sessions = [{ sessionId: 's-9', cwd: '/srv/lab', title: 'Lab work', mtime: 990_000 }]
  chip(rig, 'rs-machine', 'm2')
  await flush()
  expect(titles(rig)).toEqual(['Lab work'])
  key(rig, 'rs-search', 'Enter')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'session.resumePast', machineId: 'm2', cwd: '/srv/lab', sessionId: 's-9', provider: 'claude', accountId: 'b1' }])
})

test('the paid note shows when an API account is selected', async () => {
  const [first, ...rest] = machines()
  if (first === undefined) throw new Error('no machine')
  const api = { id: 'c1', label: 'work-key', isDefault: false, removable: true, api: { kind: 'anthropic', models: [{ id: 'model-a', label: 'A' }] } }
  const data = dashboard({ machines: [{ ...first, accounts: { claude: [...(first.accounts.claude ?? []), api] } }, ...rest] as never })
  const rig = await controlRig({ dashboard: data })
  rig.press('ctl-resume')
  await flush()
  expect(rig.all('rs-paid').length).toBe(0)
  chip(rig, 'rs-acct', 'c1')
  expect(rig.text('rs-paid')).toBe(en['models.paid'])
})
