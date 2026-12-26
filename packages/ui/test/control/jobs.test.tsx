import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { en, setUiLocale, tr } from '@scherff/client'
import type { JobEntry } from '@scherff/client/schemas'
import { must } from '../list/support'
import { JOBS, LONG_JOB, job } from './jobs-fixture'
import { controlRig, dashboard, flush, openRows } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

async function opened(jobs: JobEntry[] = JOBS, locale: 'en' | 'tr' = 'en'): Promise<ControlRig> {
  const rig = await controlRig({ dashboard: dashboard({ jobs }), locale })
  await rig.show('jobs')
  openRows(rig)
  return rig
}

const rowOf = (rig: ControlRig, id: string): HTMLElement => must(rig.by('job', 'id', id))
const part = (row: HTMLElement, id: string): string | undefined => row.querySelector(`[data-testid=${id}]`)?.textContent ?? undefined

test('the card opens the jobs view and counts the running jobs', async () => {
  const rig = await controlRig({ dashboard: dashboard({ jobs: JOBS }) })
  const card = must(rig.by('santral-card', 'view', 'jobs'))
  expect(card.querySelector('[data-testid=santral-card-title]')?.textContent).toBe(en['control.jobs'])
  expect(card.querySelector('[data-testid=santral-card-summary]')?.textContent).toBe(en['control.jobs_summary'].replace('{running}', '2'))
  await rig.show('jobs')
  expect(rig.one('santral-title').textContent).toBe(en['control.jobs'])
})

test('running jobs and ended jobs sit in two sections', async () => {
  const rig = await opened()
  const ids = (section: string): (string | null)[] =>
    [...must(rig.by('job-section', 'section', section)).querySelectorAll<HTMLElement>('[data-testid=job]')].map((row) => row.getAttribute('data-id'))
  expect(ids('running')).toEqual(['j1', 'j2'])
  expect(ids('ended')).toEqual(['j3', 'j4', 'j5', 'j6'])
})

test('a card shows name, progress, fail and diff counts, current item, state and update time', async () => {
  const row = rowOf(await opened(), 'j1')
  expect(part(row, 'job-name')).toBe('Job 1')
  expect(part(row, 'job-progress')).toBe('8 / 23 done')
  expect(part(row, 'job-fail')).toBe('1 failed')
  expect(part(row, 'job-diff')).toBe('2 different')
  expect(part(row, 'job-current')).toBe('frame_0042.png')
  expect(part(row, 'job-state')).toBe(en['jobs.state_running'])
  expect(part(row, 'job-updated')).toContain(en['jobs.updated'].replace('{time}', '').trim())
  expect(part(row, 'job-machine')).toBe('Machine: mac')
})

test('zero counts and a missing current item are not shown', async () => {
  const row = rowOf(await opened(), 'j4')
  expect(part(row, 'job-fail')).toBeUndefined()
  expect(part(row, 'job-diff')).toBeUndefined()
  expect(part(row, 'job-current')).toBeUndefined()
})

test('a closed row keeps progress, the current item and the state in sight and hides the actions', async () => {
  const rig = await controlRig({ dashboard: dashboard({ jobs: JOBS }) })
  await rig.show('jobs')
  const row = rowOf(rig, 'j1')
  expect(part(row, 'job-progress')).toBe('8 / 23 done')
  expect(part(row, 'job-current')).toBe('frame_0042.png')
  expect(part(row, 'job-state')).toBe(en['jobs.state_running'])
  expect(row.querySelector('[data-testid=job-bar]')?.getAttribute('data-percent')).toBe('39')
  expect(part(row, 'job-machine')).toBeUndefined()
  expect(row.querySelector('[data-testid=job-archive]')).toBeNull()
})

test('a finished job drops its last progress line, a job that ended otherwise keeps it as the last thing seen', async () => {
  const current = 'step 2/3, 0/1 done'
  const rig = await opened([job(1, { state: 'finished', current }), job(2, { state: 'died', current })])
  expect(part(rowOf(rig, 'j1'), 'job-current')).toBeUndefined()
  expect(rowOf(rig, 'j1').querySelector('[data-testid=job-bar]')).toBeNull()
  expect(part(rowOf(rig, 'j2'), 'job-current')).toBe(en['jobs.last_seen'].replace('{item}', current))
})

test('every state carries its own tone', async () => {
  const rig = await opened()
  const tone = (id: string): string | null => must(rowOf(rig, id).querySelector('[data-testid=job-state]')).getAttribute('data-tone')
  expect(tone('j1')).toBe('ok')
  expect(tone('j2')).toBe('warn')
  expect(tone('j3')).toBe('error')
  expect(tone('j4')).toBe('ok')
  expect(tone('j5')).toBe('error')
  expect(tone('j6')).toBe('neutral')
})

test('a silent job says since when', async () => {
  const text = part(rowOf(await opened(), 'j2'), 'job-state') ?? ''
  expect(text.startsWith(en['jobs.state_silent'].split('{time}')[0] ?? '')).toBe(true)
})

test('an unknown total shows only the done count', async () => {
  expect(part(rowOf(await opened(), 'j6'), 'job-progress')).toBe('8 done')
})

test('an offline machine is flagged', async () => {
  const rig = await opened([job(1, { machineOnline: false })])
  expect(part(rowOf(rig, 'j1'), 'job-machine')).toContain(en['jobs.offline'])
})

test('no jobs shows the empty text', async () => {
  const rig = await opened([])
  expect(rig.one('jobs').textContent).toBe(en['jobs.empty'])
})

test('the texts are Turkish', async () => {
  const cards = await controlRig({ dashboard: dashboard({ jobs: JOBS }), locale: 'tr' })
  expect(must(cards.by('santral-card', 'view', 'jobs')).querySelector('[data-testid=santral-card-title]')?.textContent).toBe(tr['control.jobs'])
  cleanup()
  const rig = await opened(JOBS, 'tr')
  const row = rowOf(rig, 'j1')
  expect(part(row, 'job-progress')).toBe('8 / 23 bitti')
  expect(part(row, 'job-fail')).toBe('1 hatalı')
  expect(part(row, 'job-state')).toBe(tr['jobs.state_running'])
})

test('a long unbroken name and current item wrap instead of widening the card', async () => {
  const row = rowOf(await opened([LONG_JOB]), 'j7')
  for (const id of ['job-name', 'job-current']) {
    const el = must(row.querySelector<HTMLElement>(`[data-testid=${id}]`))
    expect(getComputedStyle(el).overflowWrap).toBe('anywhere')
  }
})

test('the same job id on two machines gives two cards without a duplicate key warning', async () => {
  const errors: unknown[][] = []
  const real = console.error
  console.error = (...args: unknown[]) => {
    errors.push(args)
  }
  try {
    const rig = await opened([job(1), job(1, { machineId: 'm2', machineName: 'srv' })])
    expect(rig.view.container.querySelectorAll('[data-testid=job]')).toHaveLength(2)
  } finally {
    console.error = real
  }
  expect(errors).toEqual([])
})

test('archive and remove buttons carry their names and perform job actions, remove asks first', async () => {
  const rig = await opened()
  const row = rowOf(rig, 'j4')
  const archive = must(row.querySelector<HTMLElement>('[data-testid=job-archive]'))
  expect(archive.textContent).toBe(en['archive.archive'])
  rig.press(archive)
  await flush()
  const remove = must(row.querySelector<HTMLElement>('[data-testid=job-remove]'))
  expect(remove.textContent).toBe(en['archive.remove'])
  rig.answers.confirm = false
  rig.press(remove)
  await flush()
  expect(rig.confirms).toEqual([en['archive.remove_job_confirm'].replace('{name}', 'Job 4')])
  rig.answers.confirm = true
  rig.press(remove)
  await flush()
  expect(rig.intents()).toEqual([
    { type: 'job.archive', machineId: 'm1', jobId: 'j4' },
    { type: 'job.remove', machineId: 'm1', jobId: 'j4' },
  ])
})

test('a running job offers archive but no remove, every ended state offers both', async () => {
  const rig = await opened()
  const has = (id: string, testId: string) => rowOf(rig, id).querySelector(`[data-testid=${testId}]`) !== null
  for (const id of ['j1', 'j2']) {
    expect(has(id, 'job-archive')).toBe(true)
    expect(has(id, 'job-remove')).toBe(false)
  }
  for (const id of ['j3', 'j4', 'j5', 'j6']) expect(has(id, 'job-remove')).toBe(true)
})

test('archived jobs leave the sections and wait in a collapsed archive that can restore them', async () => {
  const rig = await opened([job(1), job(2, { archivedAt: Date.now() }), job(4, { state: 'finished', archivedAt: Date.now() })])
  expect(rig.all('job').length).toBe(1)
  const toggle = rig.one('job-archive-section-toggle')
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(toggle.textContent).toContain(`${en['archive.section'].toUpperCase()} (2)`)
  rig.press(toggle)
  await flush()
  expect(rig.all('job').length).toBe(3)
  expect(rig.one('job-archive-section-toggle').getAttribute('aria-label')).toBe(en['archive.collapse'])
  openRows(rig)
  const row = rowOf(rig, 'j2')
  expect(row.querySelector('[data-testid=job-archive]')).toBeNull()
  rig.press(must(row.querySelector<HTMLElement>('[data-testid=job-restore]')))
  await flush()
  expect(rig.intents()).toEqual([{ type: 'job.restore', machineId: 'm1', jobId: 'j2' }])
})

test('the bulk button archives finished jobs and is hidden when none ended', async () => {
  const rig = await opened()
  rig.press(rig.one('jobs-archive-finished'))
  await flush()
  expect(rig.intents()).toEqual([{ type: 'job.archiveFinished' }])
  cleanup()
  const running = await opened([job(1)])
  expect(running.all('jobs-archive-finished').length).toBe(0)
})

test('the archive texts are Turkish', async () => {
  const rig = await opened([job(1), job(2, { archivedAt: Date.now() }), job(4, { state: 'finished' })], 'tr')
  expect(must(rowOf(rig, 'j1').querySelector('[data-testid=job-archive]')).textContent).toBe('Arşivle')
  expect(must(rowOf(rig, 'j4').querySelector('[data-testid=job-remove]')).textContent).toBe('Kaldır')
  expect(rig.one('job-archive-section-toggle').textContent).toContain('ARŞİV (1)')
})

test('section headers are uppercased with the Turkish dotted capital I', async () => {
  await opened([job(1), job(4, { state: 'finished' }), job(5, { state: 'failed', archivedAt: Date.now() })], 'tr')
  const headings = Array.from(document.querySelectorAll('[role=heading]')).map((h) => h.textContent)
  expect(headings).toContain('BİTEN (1)')
})

const percent = (row: HTMLElement): string | null | undefined => row.querySelector('[data-testid=job-bar]')?.getAttribute('data-percent')

test('the bar fills when the failed items make up the rest of the total', async () => {
  const rig = await opened([job(1, { done: 24, fail: 2, total: 26 })])
  expect(percent(rowOf(rig, 'j1'))).toBe('100')
})

test('a job out of contact shows that as its state', async () => {
  const row = rowOf(await opened([job(1, { unreachable: true, silent: true })]), 'j1')
  expect(part(row, 'job-state')).toStartWith('no contact since ')
  expect(must(row.querySelector('[data-testid=job-state]')).getAttribute('data-tone')).toBe('warn')
})

const TRANSFER = { bytes: 3_200_000_000, total: 12_000_000_000, rate: 40_000_000 }

test('a transfer card shows bytes, a bar from bytes, speed and time left', async () => {
  const row = rowOf(await opened([job(1, { done: 0, total: undefined, transfer: TRANSFER })]), 'j1')
  expect(part(row, 'job-progress')).toBe('3.2 / 12 GB')
  expect(percent(row)).toBe('27')
  expect(part(row, 'job-transfer')).toBe('40 MB/s, about 4 min left')
})

test('a transfer card without a speed has no speed line', async () => {
  const row = rowOf(await opened([job(1, { transfer: { ...TRANSFER, rate: 0 } })]), 'j1')
  expect(part(row, 'job-transfer')).toBeUndefined()
})

test('a job on another host says where it runs', async () => {
  const rig = await opened([job(1, { host: 'ai-box' }), job(2)])
  expect(part(rowOf(rig, 'j1'), 'job-host')).toBe('Runs on: ai-box')
  expect(part(rowOf(rig, 'j2'), 'job-host')).toBeUndefined()
  cleanup()
  const turkish = await opened([job(1, { host: 'ai-box' })], 'tr')
  expect(part(rowOf(turkish, 'j1'), 'job-host')).toBe('Çalıştığı yer: ai-box')
})
