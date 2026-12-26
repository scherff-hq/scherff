import { describe, expect, test } from 'bun:test'
import type { JobOp, JobOutcome, JobSnapshot } from '@scherff/protocol'
import { jobRig, MINUTE, SECOND } from './support/jobs'
import type { JobRig } from './support/jobs'

const LOG = '/w/build.log'

const PATTERNS = { done: '^PASS', fail: '^FAIL', diff: '^DIFF', current: '^RUN (\\S+)' }

function watchOp(extra: Partial<Extract<JobOp, { kind: 'watch' }>> = {}): Extract<JobOp, { kind: 'watch' }> {
  return { kind: 'watch', name: 'matrix', logPath: LOG, patterns: PATTERNS, ...extra }
}

async function started(rig: JobRig, extra: Partial<Extract<JobOp, { kind: 'watch' }>> = {}): Promise<JobSnapshot> {
  const outcome = await rig.watcher.watch('t1', watchOp(extra))
  if (!outcome.ok || outcome.data.kind !== 'watching') throw new Error(`not watching: ${JSON.stringify(outcome)}`)
  return outcome.data.job
}

const last = (rig: JobRig): JobSnapshot => {
  const job = rig.sent.at(-1)?.job
  if (job === undefined) throw new Error('nothing sent')
  return job
}

const errorCode = (outcome: JobOutcome): string | undefined => (outcome.ok ? undefined : outcome.error.code)

describe('registration', () => {
  test('returns a running snapshot with the id and reports it to the hub at once', async () => {
    const rig = jobRig()
    rig.files.write(LOG, '')
    const job = await started(rig, { total: 23 })
    expect(job).toMatchObject({ id: 'job-1', tag: 't1', name: 'matrix', state: 'running', done: 0, fail: 0, diff: 0, total: 23, silent: false, logPath: LOG })
    expect(rig.sent).toHaveLength(1)
    expect(rig.sent[0]?.job.id).toBe('job-1')
  })

  test('a log that does not exist yet is accepted', async () => {
    const rig = jobRig()
    const job = await started(rig)
    expect(job.state).toBe('running')
    rig.files.write(LOG, 'PASS a\n')
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]?.done).toBe(1)
  })

  test('counts lines already in the log when the job is registered', async () => {
    const rig = jobRig()
    rig.files.write(LOG, 'RUN a\nPASS a\nRUN b\nFAIL b\n')
    const job = await started(rig)
    expect(job).toMatchObject({ done: 1, fail: 1, diff: 0, current: 'b' })
  })

  test('an invalid pattern, a relative path and a missing pid-free target are refused', async () => {
    const rig = jobRig()
    expect(errorCode(await rig.watcher.watch('t1', watchOp({ patterns: { done: '(' } })))).toBe('job_bad_pattern')
    expect(errorCode(await rig.watcher.watch('t1', watchOp({ logPath: 'build.log' })))).toBe('job_bad_path')
    expect(errorCode(await rig.watcher.watch('t1', watchOp({ resultPath: 'result.json' })))).toBe('job_bad_path')
    expect(rig.watcher.list()).toEqual([])
  })
})

describe('progress', () => {
  test('counts new lines incrementally and tracks the current item', async () => {
    const rig = jobRig()
    rig.files.write(LOG, 'RUN a\n')
    await started(rig, { total: 3 })
    rig.files.append(LOG, 'PASS a\nRUN b\nPAS')
    await rig.watcher.tick()
    const [job] = rig.watcher.list()
    expect(job).toMatchObject({ done: 1, current: 'b' })
    rig.files.append(LOG, 'S b\n')
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]?.done).toBe(2)
  })

  test('progress only changes are reported at most once per report interval', async () => {
    const rig = jobRig()
    rig.files.write(LOG, '')
    await started(rig, { total: 100 })
    expect(rig.sent).toHaveLength(1)
    for (let i = 0; i < 5; i++) {
      await rig.clock.advance(2 * SECOND)
      rig.files.append(LOG, 'PASS x\n')
      await rig.watcher.tick()
    }
    expect(rig.sent).toHaveLength(1)
    await rig.clock.advance(rig.settings.reportSeconds * SECOND)
    await rig.watcher.tick()
    expect(rig.sent).toHaveLength(2)
    expect(last(rig).done).toBe(5)
  })

  test('a new failure or difference is reported immediately', async () => {
    const rig = jobRig()
    rig.files.write(LOG, '')
    await started(rig, { total: 100 })
    await rig.clock.advance(SECOND)
    rig.files.append(LOG, 'FAIL x\n')
    await rig.watcher.tick()
    expect(rig.sent).toHaveLength(2)
    expect(last(rig).fail).toBe(1)
    await rig.clock.advance(SECOND)
    rig.files.append(LOG, 'DIFF y\n')
    await rig.watcher.tick()
    expect(rig.sent).toHaveLength(3)
    expect(last(rig).diff).toBe(1)
  })

  test('a truncated log is read again from the start and the counts keep growing', async () => {
    const rig = jobRig()
    rig.files.write(LOG, 'PASS a\nPASS b\nPASS c\n')
    await started(rig)
    rig.files.write(LOG, 'PASS d\n')
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]?.done).toBe(4)
  })
})

describe('finishing', () => {
  test('done reaching the total finishes the job once and stops watching it', async () => {
    const rig = jobRig()
    rig.files.write(LOG, 'PASS a\n')
    await started(rig, { total: 2 })
    rig.files.append(LOG, 'PASS b\n')
    await rig.watcher.tick()
    expect(last(rig)).toMatchObject({ state: 'finished', done: 2, endedAt: rig.clock.t })
    const count = rig.sent.length
    rig.files.append(LOG, 'PASS c\n')
    await rig.watcher.tick()
    expect(rig.sent).toHaveLength(count)
    expect(rig.watcher.list()[0]?.done).toBe(2)
  })

  test('finishing with failures is state failed', async () => {
    const rig = jobRig()
    rig.files.write(LOG, 'PASS a\nFAIL b\nPASS b\n')
    await started(rig, { total: 2 })
    expect(last(rig).state).toBe('failed')
  })

  test('a pid that exited before the total was reached means the job died', async () => {
    const rig = jobRig()
    rig.alive.add(4242)
    rig.files.write(LOG, 'PASS a\n')
    await started(rig, { total: 5, pid: 4242 })
    expect(last(rig).state).toBe('running')
    rig.alive.delete(4242)
    await rig.watcher.tick()
    expect(last(rig)).toMatchObject({ state: 'died', done: 1 })
  })

  test('a pid that exited without a total means the job finished', async () => {
    const rig = jobRig()
    rig.alive.add(4242)
    rig.files.write(LOG, '')
    await started(rig, { pid: 4242 })
    rig.alive.delete(4242)
    await rig.watcher.tick()
    expect(last(rig).state).toBe('finished')
  })

  test('lines written just before the pid exited are still counted', async () => {
    const rig = jobRig()
    rig.alive.add(4242)
    rig.files.write(LOG, '')
    await started(rig, { total: 2, pid: 4242 })
    rig.files.append(LOG, 'PASS a\nPASS b\n')
    rig.alive.delete(4242)
    await rig.watcher.tick()
    expect(last(rig)).toMatchObject({ state: 'finished', done: 2 })
  })

  test('a result file written after registration finishes the job; an older one does not', async () => {
    const rig = jobRig()
    rig.files.write(LOG, '')
    rig.files.write('/w/result.json', '{}')
    await rig.clock.advance(MINUTE)
    await started(rig, { resultPath: '/w/result.json' })
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]?.state).toBe('running')
    await rig.clock.advance(MINUTE)
    rig.files.write('/w/result.json', '{"ok":true}')
    await rig.watcher.tick()
    expect(last(rig)).toMatchObject({ state: 'finished', resultReady: true })
  })

  test('stopping marks the job stopped, reports it and is repeatable', async () => {
    const rig = jobRig()
    rig.files.write(LOG, '')
    await started(rig)
    const stopped = rig.watcher.stop('job-1')
    expect(stopped.ok && stopped.data.kind === 'stopped' ? stopped.data.job.state : undefined).toBe('stopped')
    expect(last(rig).state).toBe('stopped')
    const again = rig.watcher.stop('job-1')
    expect(again.ok).toBe(true)
    expect(rig.sent).toHaveLength(2)
    expect(errorCode(rig.watcher.stop('nope'))).toBe('job_unknown')
  })
})

describe('ending with failed or missing items', () => {
  const lines = (done: number, fail: number): string => 'PASS x\n'.repeat(done) + 'FAIL y\n'.repeat(fail)

  test('failed items count as processed, so the job ends without waiting', async () => {
    const rig = jobRig()
    rig.files.write(LOG, lines(24, 2))
    await started(rig, { total: 26 })
    await rig.watcher.tick()
    await rig.watcher.tick()
    expect(last(rig)).toMatchObject({ state: 'failed', done: 24, fail: 2 })
    expect(last(rig).reason).toBeUndefined()
  })

  test('a result file waits for lines whose scan timed out', async () => {
    const rig = jobRig()
    rig.files.write(LOG, lines(2, 0))
    const scan = rig.scan
    rig.scan = () => Promise.resolve(undefined)
    await started(rig, { total: 2, resultPath: '/w/result.json' })
    rig.files.write('/w/result.json', '{}')
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]?.state).toBe('running')
    rig.scan = scan
    for (let i = 0; i < 3; i++) await rig.watcher.tick()
    expect(last(rig)).toMatchObject({ state: 'finished', done: 2 })
  })

  test('a result file with items missing ends as failed and incomplete, and stays so after a restart', async () => {
    const rig = jobRig()
    rig.files.write(LOG, lines(2, 0))
    await started(rig, { total: 7, resultPath: '/w/result.json' })
    rig.files.write('/w/result.json', '{}')
    await rig.watcher.tick()
    expect(last(rig)).toMatchObject({ state: 'failed', reason: 'incomplete', done: 2 })
    expect(jobRig({}, rig).watcher.list()[0]?.reason).toBe('incomplete')
  })

  test('a result file without a total means finished', async () => {
    const rig = jobRig()
    rig.files.write(LOG, lines(2, 0))
    await started(rig, { resultPath: '/w/result.json' })
    rig.files.write('/w/result.json', '{}')
    await rig.watcher.tick()
    expect(last(rig).state).toBe('finished')
  })

  test('a result file does not end the job before the whole log was read', async () => {
    const rig = jobRig({ readBudgetBytes: 64 })
    rig.files.write(LOG, '')
    await started(rig, { total: 40, resultPath: '/w/result.json' })
    rig.files.append(LOG, `${lines(39, 0)}PASS last`)
    rig.files.write('/w/result.json', '{}')
    for (let i = 0; i < 12; i++) await rig.watcher.tick()
    expect(last(rig)).toMatchObject({ state: 'finished', done: 40 })
  })

  test('a pid that exited below the total still means died', async () => {
    const rig = jobRig()
    rig.alive.add(4242)
    rig.files.write(LOG, lines(1, 1))
    await started(rig, { total: 5, pid: 4242 })
    rig.alive.delete(4242)
    await rig.watcher.tick()
    expect(last(rig)).toMatchObject({ state: 'died', done: 1, fail: 1 })
  })
})

describe('silence', () => {
  test('the job turns silent after the limit and clears when the log grows again', async () => {
    const rig = jobRig({ silenceMinutes: 10 })
    rig.files.write(LOG, 'PASS a\n')
    await started(rig)
    await rig.clock.advance(9 * MINUTE)
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]?.silent).toBe(false)
    await rig.clock.advance(2 * MINUTE)
    await rig.watcher.tick()
    expect(last(rig)).toMatchObject({ silent: true, activityAt: rig.clock.t - 11 * MINUTE })
    const count = rig.sent.length
    await rig.clock.advance(MINUTE)
    await rig.watcher.tick()
    expect(rig.sent).toHaveLength(count)
    rig.files.append(LOG, 'PASS b\n')
    await rig.watcher.tick()
    expect(last(rig).silent).toBe(false)
  })

  test('a per-job limit beats the configured default', async () => {
    const rig = jobRig({ silenceMinutes: 60 })
    rig.files.write(LOG, '')
    await started(rig, { silenceMinutes: 5 })
    await rig.clock.advance(6 * MINUTE)
    await rig.watcher.tick()
    expect(last(rig).silent).toBe(true)
  })

  test('half a line without a newline still counts as activity', async () => {
    const rig = jobRig({ silenceMinutes: 10 })
    rig.files.write(LOG, '')
    await started(rig)
    await rig.clock.advance(8 * MINUTE)
    rig.files.append(LOG, 'PAS')
    await rig.watcher.tick()
    await rig.clock.advance(8 * MINUTE)
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]?.silent).toBe(false)
  })
})

describe('persistence and reporting', () => {
  test('a new watcher resumes from the stored offset without counting again', async () => {
    const rig = jobRig()
    rig.files.write(LOG, 'PASS a\nPASS b\n')
    await started(rig, { total: 10 })
    const again = jobRig({}, rig)
    rig.files.append(LOG, 'PASS c\n')
    await again.watcher.tick()
    expect(again.watcher.list()[0]).toMatchObject({ id: 'job-1', done: 3, state: 'running' })
  })

  test('after a restart the current state is reported again', async () => {
    const rig = jobRig()
    rig.files.write(LOG, '')
    await started(rig)
    const again = jobRig({}, rig)
    await again.watcher.tick()
    expect(again.sent.map((m) => m.job.id)).toEqual(['job-1'])
  })

  test('a job that finished while the hub was away is reported when the link returns', async () => {
    const rig = jobRig()
    rig.link.open = false
    rig.files.write(LOG, 'PASS a\n')
    await started(rig, { total: 1 })
    expect(rig.sent).toEqual([])
    await rig.watcher.tick()
    expect(rig.sent).toEqual([])
    rig.link.open = true
    await rig.watcher.tick()
    expect(last(rig)).toMatchObject({ state: 'finished' })
    await rig.watcher.tick()
    expect(rig.sent).toHaveLength(1)
  })

  test('finished jobs stay listed for the keep period and are dropped afterwards', async () => {
    const rig = jobRig({ keepHours: 1 })
    rig.files.write(LOG, 'PASS a\n')
    await started(rig, { total: 1 })
    await rig.clock.advance(30 * MINUTE)
    await rig.watcher.tick()
    expect(rig.watcher.list()).toHaveLength(1)
    await rig.clock.advance(31 * MINUTE)
    await rig.watcher.tick()
    expect(rig.watcher.list()).toEqual([])
    expect(rig.store.jobs).toEqual([])
  })

  test('an unreported finished job is not dropped', async () => {
    const rig = jobRig({ keepHours: 1 })
    rig.link.open = false
    rig.files.write(LOG, 'PASS a\n')
    await started(rig, { total: 1 })
    await rig.clock.advance(2 * 60 * MINUTE)
    await rig.watcher.tick()
    expect(rig.watcher.list()).toHaveLength(1)
  })

  test('nothing is written to the store when nothing changed', async () => {
    const rig = jobRig()
    rig.files.write(LOG, '')
    await started(rig)
    const saves = rig.store.saves
    await rig.clock.advance(SECOND)
    await rig.watcher.tick()
    expect(rig.store.saves).toBe(saves)
  })

  test('list returns jobs of every session on the machine', async () => {
    const rig = jobRig()
    rig.files.write(LOG, '')
    await started(rig)
    await rig.watcher.watch('t2', watchOp({ name: 'other' }))
    expect(rig.watcher.list().map((j) => [j.tag, j.name])).toEqual([
      ['t1', 'matrix'],
      ['t2', 'other'],
    ])
  })
})
