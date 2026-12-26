import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, fireEvent } from '@testing-library/react'
import { en, setUiLocale } from '@scherff/client'
import type { AlarmEntry, JobEntry } from '@scherff/client/schemas'
import { chatRig, flush } from '../chat/support'
import { conversation, ulid } from '../support'
import { must } from '../list/support'
import { job } from './jobs-fixture'
import { CAPS, dashboard, session } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

function alarm(n: number, conversationId: string | undefined, extra: Partial<AlarmEntry> = {}): AlarmEntry {
  return {
    id: ulid(100 + n),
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

const SNAPSHOT = {
  now: 600_000,
  runningCount: 2,
  finishedCount: 1,
  running: [
    { description: 'Sweep the logs', agentType: 'explore', startedAt: 0, lastActivityAt: 500_000, activity: 'Reading the log index' },
    { description: 'Check the tests', startedAt: 100_000, lastActivityAt: 500_000 },
  ],
  finished: [{ description: 'Read the docs', startedAt: 0, lastActivityAt: 60_000, activity: 'Stale words' }],
}

const JOBS: JobEntry[] = [
  job(1, { conversationId: ulid(1) }),
  job(2, { conversationId: ulid(2), state: 'finished', endedAt: 1 }),
  job(3, { conversationId: ulid(3) }),
  job(4),
]

const ALARMS = [alarm(1, ulid(1)), alarm(2, ulid(3)), alarm(3, undefined)]

async function opened(extra: Parameters<typeof session>[1] = {}) {
  const rig = chatRig({ dashboard: dashboard({ sessions: [session(2, extra)], jobs: JOBS, alarms: ALARMS }) })
  rig.state.conversations.set(ulid(2), { ...conversation(2), rolledFrom: ulid(1) })
  rig.result.value = { ok: true, subagents: SNAPSHOT }
  await rig.open(2)
  return rig
}

const click = (node: Element | null): void => {
  act(() => {
    fireEvent.click(must(node))
  })
}
const chipOf = (rig: Awaited<ReturnType<typeof opened>>): HTMLElement =>
  must(rig.view.container.querySelector<HTMLElement>('[data-testid=head-chip][data-kind=links]'))

async function sheet(extra: Parameters<typeof session>[1] = {}) {
  const rig = await opened(extra)
  click(chipOf(rig))
  await flush()
  return rig
}

test('the chip counts the jobs and alarms of the chain only, with zeros kept', async () => {
  const rig = await opened({ capabilities: { ...CAPS, subagents: false } })
  expect(chipOf(rig).textContent).toBe(en['session.chip_short'].replace('{jobs}', '1').replace('{alarms}', '1'))
  cleanup()
  const empty = chatRig({ dashboard: dashboard({ sessions: [session(1, { capabilities: { ...CAPS, subagents: false } })] }) })
  await empty.open(1)
  expect(empty.view.container.querySelector('[data-kind=links]')?.textContent).toBe(en['session.chip_short'].replace('{jobs}', '0').replace('{alarms}', '0'))
})

test('the sheet lists the jobs and alarms of the chain with the same cards and no bulk or settings controls', async () => {
  const rig = await sheet()
  expect(rig.view.getByTestId('session-sheet')).toBeDefined()
  expect(rig.view.queryAllByTestId('job-name').map((node) => node.textContent)).toEqual(['Job 1'])
  expect(rig.view.queryAllByTestId('alarm-title').map((node) => node.textContent)).toEqual(['Alarm 1'])
  expect(rig.view.queryAllByTestId('jobs-archive-finished').length).toBe(0)
  expect(rig.view.queryAllByTestId('alarm-settings').length).toBe(0)
})

test('the sheet shows its own section headings without an outer title, and a short line for an empty section', async () => {
  const rig = await sheet()
  const text = rig.view.getByTestId('session-sheet-body').textContent
  expect(text).toContain(`${en['session.jobs_running']} (1)`.toLocaleUpperCase('en'))
  expect(text).toContain(`${en['session.jobs_ended']} (1)`.toLocaleUpperCase('en'))
  expect(text).toContain(`${en['session.alarms_active']} (1)`.toLocaleUpperCase('en'))
  expect(rig.view.queryAllByTestId('session-jobs').length).toBe(0)
  cleanup()
  const bare = chatRig({ dashboard: dashboard({ sessions: [session(1)] }) })
  await bare.open(1)
  click(chipOf(bare))
  await flush()
  const body = bare.view.getByTestId('session-sheet-body').textContent
  expect(body).toContain(en['session.empty_jobs'])
  expect(body).toContain(en['session.empty_alarms'])
})

type Rig = Awaited<ReturnType<typeof opened>>
const fold = (rig: Rig, id: string): HTMLElement => must(rig.view.container.querySelector<HTMLElement>(`[data-testid=${id}]`))
const toggleOf = (rig: Rig, id: string): HTMLElement => must(fold(rig, id).querySelector<HTMLElement>(`[data-testid=${id}-toggle]`))
const sectionFold = (rig: Rig, section: string, id: string): HTMLElement =>
  must(rig.view.container.querySelector<HTMLElement>(`[data-section=${section}] [data-testid=${id}]`))

test('running jobs, active alarms and subagents start open while finished jobs and paused alarms start closed, all with their counts', async () => {
  const rig = chatRig({
    dashboard: dashboard({ sessions: [session(2)], jobs: JOBS, alarms: [...ALARMS, alarm(4, ulid(1), { status: 'paused' })] }),
  })
  rig.state.conversations.set(ulid(2), { ...conversation(2), rolledFrom: ulid(1) })
  rig.result.value = { ok: true, subagents: SNAPSHOT }
  await rig.open(2)
  click(chipOf(rig))
  await flush()
  expect(sectionFold(rig, 'running', 'job-fold').getAttribute('data-open')).toBe('true')
  expect(sectionFold(rig, 'ended', 'job-fold').getAttribute('data-open')).toBe('false')
  expect(sectionFold(rig, 'active', 'alarm-fold').getAttribute('data-open')).toBe('true')
  expect(sectionFold(rig, 'paused', 'alarm-fold').getAttribute('data-open')).toBe('false')
  expect(sectionFold(rig, 'running', 'agent-fold').getAttribute('data-open')).toBe('true')
  expect(sectionFold(rig, 'finished', 'agent-fold').getAttribute('data-open')).toBe('false')
  const body = rig.view.getByTestId('session-sheet-body').textContent
  expect(body).toContain(`${en['session.jobs_ended']} (1)`.toLocaleUpperCase('en'))
  expect(body).toContain(`${en['session.alarms_paused']} (1)`.toLocaleUpperCase('en'))
  expect(body).toContain(`${en['session.agents_running']} (2)`.toLocaleUpperCase('en'))
  expect(body).toContain(`${en['session.agents_finished']} (1)`.toLocaleUpperCase('en'))
  expect(rig.view.queryAllByTestId('agent-state').map((node) => node.textContent)).toEqual([en['jobs.state_running'], en['jobs.state_running']])
  expect(rig.view.queryAllByTestId('job-name').map((node) => node.textContent)).toEqual(['Job 1'])
  expect(rig.view.queryAllByTestId('alarm-title').map((node) => node.textContent)).toEqual(['Alarm 1'])
})

test('a section toggles with the section labels, keeps its count while collapsed and hides its rows', async () => {
  const rig = await sheet()
  const alarms = toggleOf(rig, 'alarm-fold')
  expect(alarms.getAttribute('aria-label')).toBe(en['section.collapse'])
  expect(alarms.getAttribute('aria-expanded')).toBe('true')
  click(alarms)
  expect(rig.view.queryAllByTestId('alarm-title').length).toBe(0)
  expect(toggleOf(rig, 'alarm-fold').getAttribute('aria-label')).toBe(en['section.expand'])
  expect(toggleOf(rig, 'alarm-fold').textContent).toContain(`${en['session.alarms_active']} (1)`.toLocaleUpperCase('en'))
  click(toggleOf(rig, 'alarm-fold'))
  expect(rig.view.queryAllByTestId('alarm-title').length).toBe(1)
  click(sectionFold(rig, 'ended', 'job-fold').querySelector('[data-testid=job-fold-toggle]'))
  expect(rig.view.queryAllByTestId('job-name').map((node) => node.textContent)).toEqual(['Job 1', 'Job 2'])
  click(sectionFold(rig, 'running', 'agent-fold').querySelector('[data-testid=agent-fold-toggle]'))
  expect(fold(rig, 'session-agents').textContent).not.toContain('Sweep the logs')
  expect(fold(rig, 'session-agents').textContent).toContain(`${en['session.agents_running']} (2)`.toLocaleUpperCase('en'))
  click(sectionFold(rig, 'finished', 'agent-fold').querySelector('[data-testid=agent-fold-toggle]'))
  expect(fold(rig, 'session-agents').textContent).toContain('Read the docs')
  expect(rig.view.queryAllByTestId('agent-state').map((node) => node.textContent)).toEqual([en['jobs.state_finished']])
})

test('the cards in the sheet send their usual actions', async () => {
  const rig = await sheet()
  for (const more of rig.view.getByTestId('session-sheet-body').querySelectorAll('[data-testid=more]')) click(more)
  click(rig.view.queryAllByTestId('job-archive')[0] ?? null)
  await flush()
  click(rig.view.queryAllByTestId('alarm-pause')[0] ?? null)
  await flush()
  const performed = rig.intents().map((call) => (call.body as { action: { type: string } }).action.type)
  expect(performed).toEqual(['job.archive', 'alarm.pause'])
})

test('the chip fetches the agent count when it mounts and shows it without the sheet being opened', async () => {
  const rig = await opened()
  await flush()
  expect(rig.view.queryAllByTestId('session-sheet-body').length).toBe(0)
  expect(rig.snapshots().length).toBe(1)
  expect(chipOf(rig).textContent).toBe(en['session.chip'].replace('{jobs}', '1').replace('{alarms}', '1').replace('{agents}', '2'))
})

test('opening the sheet fetches the subagents quietly, lists them and puts their number on the chip', async () => {
  const rig = await sheet()
  const request = { type: 'perform', action: { type: 'session.subagents', conversationId: ulid(2), quiet: true } }
  expect(rig.snapshots().map((call) => call.body)).toEqual([request, request])
  const agents = rig.view.getByTestId('session-agents')
  expect(agents.textContent).toContain('Sweep the logs')
  expect(agents.textContent).toContain('Check the tests')
  expect(chipOf(rig).textContent).toBe(en['session.chip'].replace('{jobs}', '1').replace('{alarms}', '1').replace('{agents}', '2'))
})

test('a running agent shows its activity on its own line and a finished one does not', async () => {
  const rig = await sheet()
  const lines = rig.view.queryAllByTestId('agent-activity').map((node) => node.textContent)
  expect(lines).toEqual(['Reading the log index'])
  expect(rig.view.getByTestId('session-agents').textContent).not.toContain('Stale words')
})

test('a session whose provider has no subagents gets no agents section and no request', async () => {
  const rig = await sheet({ capabilities: { ...CAPS, subagents: false } })
  expect(rig.view.queryAllByTestId('session-agents').length).toBe(0)
  expect(rig.intents().length).toBe(0)
})

test('the chip says zero agents when the session has none, without the sheet being opened', async () => {
  const rig = chatRig({ dashboard: dashboard({ sessions: [session(1)] }) })
  rig.result.value = { ok: true, subagents: { now: 1, runningCount: 0, finishedCount: 0, running: [], finished: [] } }
  await rig.open(1)
  await flush()
  expect(chipOf(rig).textContent).toBe(en['session.chip'].replace('{jobs}', '0').replace('{alarms}', '0').replace('{agents}', '0'))
})

test('an empty snapshot says there are no subagents', async () => {
  const rig = await opened()
  rig.result.value = { ok: true, subagents: { now: 1, runningCount: 0, finishedCount: 0, running: [], finished: [] } }
  click(chipOf(rig))
  await flush()
  expect(rig.view.getByTestId('session-agents').textContent).toContain(en['subagents.none'])
})

test('the close button and the backdrop close the sheet, and so does changing conversation', async () => {
  const rig = await sheet()
  click(rig.view.getByTestId('santral-close'))
  await flush()
  expect(rig.view.queryAllByTestId('session-sheet').length).toBe(0)
  click(chipOf(rig))
  await flush()
  act(() => {
    fireEvent.mouseDown(rig.view.getByTestId('session-sheet-backdrop'))
  })
  await flush()
  expect(rig.view.queryAllByTestId('session-sheet').length).toBe(0)
  click(chipOf(rig))
  await flush()
  await rig.open(1)
  expect(rig.view.queryAllByTestId('session-sheet').length).toBe(0)
})

test('a dashboard from a hub that sends no conversation on alarms still renders', async () => {
  const rig = chatRig({ dashboard: dashboard({ sessions: [session(1)], jobs: [], alarms: [alarm(1, undefined)] }) })
  await rig.open(1)
  click(chipOf(rig))
  await flush()
  expect(rig.view.queryAllByTestId('alarm').length).toBe(0)
  expect(rig.view.getByTestId('session-sheet')).toBeDefined()
})
