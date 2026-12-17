import { expect, test } from 'bun:test'
import type { Conversation } from '@scherff/sdk/browser'
import { chainOf, en, linksChip, sessionLinks, tr, translate } from '../src'
import type { AlarmEntry, DashboardState, JobEntry } from '../src/api/schemas'

const id = (n: number): string => n.toString(16).padStart(26, '0').toUpperCase()

function conversations(links: [number, number | undefined][]): Map<string, Conversation> {
  return new Map(links.map(([n, from]) => [id(n), { id: id(n), ...(from === undefined ? {} : { rolledFrom: id(from) }) } as Conversation]))
}

function job(n: number, conversationId: string | undefined, extra: Partial<JobEntry> = {}): JobEntry {
  return {
    id: `j${String(n)}`,
    machineId: 'm1',
    name: `Job ${String(n)}`,
    state: 'running',
    done: 0,
    fail: 0,
    diff: 0,
    silent: false,
    startedAt: 1,
    activityAt: 1,
    updatedAt: 1,
    ...(conversationId === undefined ? {} : { conversationId }),
    ...extra,
  }
}

function alarm(n: number, conversationId: string | undefined, extra: Partial<AlarmEntry> = {}): AlarmEntry {
  return {
    id: id(100 + n),
    title: `Alarm ${String(n)}`,
    status: 'active',
    target: 'session',
    createdBy: { kind: 'user', via: 'web' },
    schedule: { kind: 'cron', cron: '0 * * * *', timezone: 'UTC' },
    notifyOnFire: false,
    ...(conversationId === undefined ? {} : { conversationId }),
    ...extra,
  }
}

const dash = (jobs: JobEntry[], alarms: AlarmEntry[]): DashboardState => ({ jobs, alarms }) as DashboardState

test('the chain is the conversation and every predecessor it rolled from, and a loop ends', () => {
  const all = conversations([
    [1, undefined],
    [2, 1],
    [3, 2],
    [4, undefined],
  ])
  expect([...chainOf(all, id(3))]).toEqual([id(3), id(2), id(1)])
  expect([...chainOf(all, id(1))]).toEqual([id(1)])
  expect([...chainOf(all, id(9))]).toEqual([id(9)])
  const loop = conversations([
    [1, 2],
    [2, 1],
  ])
  expect(chainOf(loop, id(1)).size).toBe(2)
})

test('only jobs and alarms of the chain are kept, and entries without a conversation never match', () => {
  const all = conversations([
    [1, undefined],
    [2, 1],
    [3, undefined],
  ])
  const links = sessionLinks(
    dash([job(1, id(1)), job(2, id(2)), job(3, id(3)), job(4, undefined)], [alarm(1, id(1)), alarm(2, id(3)), alarm(3, undefined)]),
    all,
    id(2),
  )
  expect(links.jobs.map((item) => item.id)).toEqual(['j1', 'j2'])
  expect(links.alarms.map((item) => item.title)).toEqual(['Alarm 1'])
  expect(sessionLinks(dash([job(1, id(1))], []), all, id(3)).jobs).toEqual([])
  expect(sessionLinks(undefined, all, id(2))).toEqual({ jobs: [], alarms: [] })
})

test('the chip counts running jobs and active alarms only, shows zeros, and leaves the agents out until they are known', () => {
  const links = sessionLinks(
    dash(
      [job(1, id(1)), job(2, id(1), { state: 'finished' }), job(3, id(1), { archivedAt: 5, state: 'failed' })],
      [alarm(1, id(1)), alarm(2, id(1), { status: 'done' })],
    ),
    conversations([[1, undefined]]),
    id(1),
  )
  expect(linksChip(links, undefined)).toBe(en['session.chip_short'].replace('{jobs}', '1').replace('{alarms}', '1'))
  expect(linksChip(links, null)).toBe(en['session.chip_pending'].replace('{jobs}', '1').replace('{alarms}', '1'))
  expect(linksChip(links, 3)).toBe(en['session.chip'].replace('{jobs}', '1').replace('{alarms}', '1').replace('{agents}', '3'))
  expect(linksChip({ jobs: [], alarms: [] }, 0)).toContain('0')
  expect(String(translate('tr', 'session.chip', { jobs: 2, alarms: 1, agents: 3 }))).toBe('2 iş · 1 alarm · 3 ajan')
  expect(String(translate('tr', 'session.chip_pending', { jobs: 2, alarms: 1 }))).toBe('2 iş · 1 alarm · – ajan')
  expect(tr['session.chip_short']).toContain('{jobs}')
})
