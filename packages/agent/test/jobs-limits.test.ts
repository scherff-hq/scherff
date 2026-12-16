import { describe, expect, test } from 'bun:test'
import type { JobOp, JobOutcome, JobSnapshot } from '@scherff/protocol'
import { jobRig, MINUTE, syncScanner } from './support/jobs'
import type { JobRig } from './support/jobs'

const LOG = '/w/build.log'

type Watch = Extract<JobOp, { kind: 'watch' }>

const watchOp = (extra: Partial<Watch> = {}): Watch => ({ kind: 'watch', name: 'matrix', logPath: LOG, patterns: { done: '^PASS', fail: '^FAIL' }, ...extra })

async function started(rig: JobRig, extra: Partial<Watch> = {}): Promise<JobSnapshot> {
  const outcome = await rig.watcher.watch('t1', watchOp(extra))
  if (!outcome.ok || outcome.data.kind !== 'watching') throw new Error(`not watching: ${JSON.stringify(outcome)}`)
  return outcome.data.job
}

const errorCode = (outcome: JobOutcome): string | undefined => (outcome.ok ? undefined : outcome.error.code)

describe('log paths that are not regular files', () => {
  test('a directory is refused with job_bad_path and nothing is kept', async () => {
    const rig = jobRig()
    rig.files.special.add('/w/dir')
    expect(errorCode(await rig.watcher.watch('t1', watchOp({ logPath: '/w/dir' })))).toBe('job_bad_path')
    expect(rig.watcher.list()).toEqual([])
    expect(rig.store.saves).toBe(0)
  })

  test('a read that throws at registration leaves no job behind', async () => {
    const rig = jobRig()
    rig.files.write(LOG, 'PASS a\n')
    rig.files.read = () => {
      throw new Error('EISDIR')
    }
    const error = await rig.watcher.watch('t1', watchOp()).then(
      () => undefined,
      (e: unknown) => e,
    )
    expect((error as Error).message).toBe('EISDIR')
    expect(rig.watcher.list()).toEqual([])
  })

  test('one job whose log cannot be read does not stop the others', async () => {
    const rig = jobRig()
    rig.files.write(LOG, '')
    rig.files.write('/w/other.log', '')
    await started(rig)
    await started(rig, { logPath: '/w/other.log', name: 'other' })
    const read = rig.files.read
    rig.files.append('/w/other.log', 'PASS x\n')
    rig.files.read = (path, offset, length) => {
      if (path === LOG) throw new Error('EISDIR')
      return read(path, offset, length)
    }
    await rig.watcher.tick()
    expect(rig.watcher.list().map((j) => [j.name, j.done])).toEqual([
      ['matrix', 0],
      ['other', 1],
    ])
    expect(rig.failures).toHaveLength(1)
  })

  test('a stored job whose log became a directory does not break the others after a restart', async () => {
    const rig = jobRig()
    rig.files.write(LOG, '')
    rig.files.write('/w/other.log', '')
    await started(rig)
    await started(rig, { logPath: '/w/other.log', name: 'other' })
    rig.files.special.add(LOG)
    rig.files.append('/w/other.log', 'PASS x\n')
    const again = jobRig({}, rig)
    await again.watcher.tick()
    expect(again.watcher.list().map((j) => [j.name, j.done])).toEqual([
      ['matrix', 0],
      ['other', 1],
    ])
  })
})

describe('running job limit', () => {
  test('a job over the limit is refused with job_limit and ended jobs do not count', async () => {
    const rig = jobRig({ maxRunning: 2 })
    rig.files.write(LOG, '')
    await started(rig)
    await started(rig, { total: 1 })
    expect(errorCode(await rig.watcher.watch('t1', watchOp()))).toBe('job_limit')
    rig.files.append(LOG, 'PASS a\n')
    await rig.watcher.tick()
    expect(errorCode(await rig.watcher.watch('t1', watchOp()))).toBeUndefined()
  })
})

describe('scanning limits', () => {
  test('a line longer than the limit is matched on its first characters only', async () => {
    const rig = jobRig({ maxLineChars: 20 })
    rig.files.write(LOG, `${'x'.repeat(30)}FAIL\nFAIL real\n`)
    expect((await started(rig)).fail).toBe(1)
  })

  test('a scan that runs out of time resumes at the next line without losing or repeating any', async () => {
    const rig = jobRig({ scanBudgetMs: 1000 })
    const lines = Array.from({ length: 10 }, (_, i) => `PASS ${String(i)}\n`)
    rig.files.write(LOG, lines.join(''))
    let step = 400
    rig.clock.now = () => (rig.clock.t += step)
    const first = await started(rig)
    expect(first.done).toBeGreaterThan(0)
    expect(first.done).toBeLessThan(10)
    step = 0
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]?.done).toBe(10)
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]?.done).toBe(10)
  })
})

describe('scan budget across jobs', () => {
  test('one tick shares a single budget and the next tick starts with another job', async () => {
    const rig = jobRig({ scanBudgetMs: 1000 })
    const logs = ['/w/a.log', '/w/b.log', '/w/c.log']
    for (const log of logs) rig.files.write(log, '')
    for (const log of logs) await rig.watcher.watch('t1', watchOp({ logPath: log }))
    for (const log of logs) rig.files.append(log, Array.from({ length: 10 }, (_, i) => `PASS ${String(i)}\n`).join(''))
    rig.clock.now = () => (rig.clock.t += 600)
    const done = (): number[] => rig.watcher.list().map((job) => job.done)
    await rig.watcher.tick()
    const afterFirst = done()
    expect(afterFirst[0]).toBeGreaterThan(0)
    expect(afterFirst[1]).toBe(0)
    expect(afterFirst[2]).toBe(0)
    await rig.watcher.tick()
    const afterSecond = done()
    expect(afterSecond[0]).toBe(afterFirst[0] ?? 0)
    expect(afterSecond[1]).toBeGreaterThan(0)
    expect(afterSecond[2]).toBe(0)
    await rig.watcher.tick()
    expect(done()[2]).toBeGreaterThan(0)
  })
})

describe('a job that exits with a backlog', () => {
  test('is not marked died until the log has been read to its end', async () => {
    const rig = jobRig({ readChunkBytes: 8, readBudgetBytes: 16 })
    rig.alive.add(4242)
    rig.files.write(LOG, '')
    await started(rig, { total: 20, pid: 4242 })
    rig.files.append(LOG, Array.from({ length: 10 }, () => 'PASS a\n').join(''))
    rig.alive.delete(4242)
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]?.state).toBe('running')
    for (let i = 0; i < 20; i++) await rig.watcher.tick()
    expect(rig.watcher.list()[0]).toMatchObject({ state: 'died', done: 10 })
  })

  test('a finished job with a backlog counts every line before it ends', async () => {
    const rig = jobRig({ readChunkBytes: 8, readBudgetBytes: 16 })
    rig.alive.add(4242)
    rig.files.write(LOG, '')
    await started(rig, { pid: 4242 })
    rig.files.append(LOG, Array.from({ length: 10 }, () => 'PASS a\n').join(''))
    rig.alive.delete(4242)
    for (let i = 0; i < 20; i++) await rig.watcher.tick()
    expect(rig.watcher.list()[0]).toMatchObject({ state: 'finished', done: 10 })
  })

  test('an unfinished last line is counted as the final line once the process is gone', async () => {
    const rig = jobRig()
    rig.alive.add(4242)
    rig.files.write(LOG, 'PASS a\nPASS b')
    await started(rig, { pid: 4242 })
    expect(rig.watcher.list()[0]).toMatchObject({ state: 'running', done: 1 })
    rig.alive.delete(4242)
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]).toMatchObject({ state: 'finished', done: 2 })
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]).toMatchObject({ state: 'finished', done: 2 })
  })

  test('an unfinished last line of a running job waits for its line break', async () => {
    const rig = jobRig()
    rig.alive.add(4242)
    rig.files.write(LOG, 'PASS a\nPAS')
    await started(rig, { pid: 4242 })
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]).toMatchObject({ state: 'running', done: 1 })
    rig.files.append(LOG, 'S b\n')
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]).toMatchObject({ state: 'running', done: 2 })
  })
})

describe('after an agent restart', () => {
  test('lines written while the agent was away count as activity and the job is not reported silent', async () => {
    const rig = jobRig({ silenceMinutes: 10 })
    rig.files.write(LOG, 'PASS a\n')
    await started(rig)
    await rig.clock.advance(20 * MINUTE)
    rig.files.append(LOG, 'PASS b\n')
    const again = jobRig({}, rig)
    await again.watcher.tick()
    expect(again.watcher.list()[0]).toMatchObject({ done: 2, silent: false, activityAt: rig.clock.t })
  })
})

describe('process identity', () => {
  test('a pid reused by another process counts as gone', async () => {
    const rig = jobRig()
    rig.alive.add(4242)
    rig.starts.set(4242, 'Mon Dec 15 10:00:00 2026')
    rig.files.write(LOG, 'PASS a\n')
    await started(rig, { total: 5, pid: 4242 })
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]?.state).toBe('running')
    rig.starts.set(4242, 'Tue Dec 16 03:00:00 2026')
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]?.state).toBe('died')
  })
})

describe('result file times', () => {
  test('a result written in the second before registration counts despite whole second mtimes', async () => {
    const rig = jobRig()
    rig.files.write(LOG, '')
    rig.files.write('/w/result.json', '{}')
    await rig.clock.advance(500)
    await started(rig, { resultPath: '/w/result.json' })
    expect(rig.watcher.list()[0]?.state).toBe('finished')
  })
})

describe('a line that takes too long to match', () => {
  const slowOn =
    (marker: string, rig: JobRig): JobRig['scan'] =>
    (request, grace) =>
      request.lines.some((line) => line.includes(marker)) ? Promise.resolve(undefined) : syncScan(rig)(request, grace)

  const syncScan = (rig: JobRig): JobRig['scan'] => syncScanner(rig.clock).scan

  test('is retried line by line and skipped when it times out again, without counting it', async () => {
    const rig = jobRig()
    rig.scan = slowOn('BAD', rig)
    rig.files.write(LOG, 'PASS 1\nPASS 2\nBAD\nPASS 3\n')
    await started(rig)
    expect(rig.watcher.list()[0]).toMatchObject({ done: 0 })
    expect(rig.store.jobs[0]?.offset).toBe(0)
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]).toMatchObject({ done: 2 })
    expect(rig.store.jobs[0]?.offset).toBe(14)
    expect(rig.store.jobs[0]?.skippedLines).toBeUndefined()
    await rig.watcher.tick()
    expect(rig.store.jobs[0]).toMatchObject({ offset: 18, skippedLines: 1 })
    expect(rig.failures).toHaveLength(1)
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]).toMatchObject({ done: 3, state: 'running' })
    await rig.watcher.tick()
    expect(rig.store.jobs[0]).toMatchObject({ offset: 25, skippedLines: 1 })
    expect(rig.failures).toHaveLength(1)
    expect(Object.keys(rig.watcher.list()[0] ?? {})).not.toContain('skippedLines')
  })

  test('a single slow line is skipped on its second timeout', async () => {
    const rig = jobRig()
    rig.scan = slowOn('BAD', rig)
    rig.files.write(LOG, 'BAD\n')
    await started(rig)
    expect(rig.store.jobs[0]).toMatchObject({ offset: 0 })
    await rig.watcher.tick()
    expect(rig.store.jobs[0]).toMatchObject({ offset: 4, skippedLines: 1 })
  })

  test('a retried line gets the full scan budget even when the tick has little left', async () => {
    const rig = jobRig()
    const budgets: number[] = []
    rig.scan = (request, grace) => {
      if (request.lines.some((line) => line.includes('BAD'))) {
        budgets.push(request.budgetMs)
        return Promise.resolve(undefined)
      }
      if (request.lines.some((line) => line.includes('SLOW'))) rig.clock.t += 900
      return syncScan(rig)(request, grace)
    }
    rig.files.write('/w/slow.log', '')
    rig.files.write(LOG, 'BAD\n')
    await started(rig, { logPath: '/w/slow.log', name: 'slow' })
    await started(rig)
    rig.files.append('/w/slow.log', 'SLOW\n')
    await rig.watcher.tick()
    expect(budgets).toEqual([rig.settings.scanBudgetMs, rig.settings.scanBudgetMs])
    expect(rig.store.jobs.find((job) => job.name === 'matrix')).toMatchObject({ offset: 4, skippedLines: 1 })
  })

  test('a slow line in one job does not hold back another job', async () => {
    const rig = jobRig()
    rig.scan = slowOn('BAD', rig)
    rig.files.write(LOG, 'BAD\n')
    rig.files.write('/w/other.log', '')
    await started(rig)
    await started(rig, { logPath: '/w/other.log', name: 'other' })
    rig.files.append('/w/other.log', 'PASS x\nPASS y\n')
    await rig.watcher.tick()
    await rig.watcher.tick()
    expect(rig.watcher.list().map((j) => [j.name, j.done])).toEqual([
      ['matrix', 0],
      ['other', 2],
    ])
  })

  test('the skip count is kept across an agent restart', async () => {
    const rig = jobRig()
    rig.scan = slowOn('BAD', rig)
    rig.files.write(LOG, 'BAD\nPASS 1\n')
    await started(rig)
    await rig.watcher.tick()
    await rig.watcher.tick()
    expect(rig.store.jobs[0]).toMatchObject({ offset: 4, skippedLines: 1 })
    const again = jobRig({}, rig)
    await again.watcher.tick()
    expect(again.store.jobs[0]).toMatchObject({ offset: 11, skippedLines: 1 })
    expect(again.watcher.list()[0]).toMatchObject({ done: 1 })
  })

  test('closing the watcher closes the scanner and stops ticking', async () => {
    const rig = jobRig()
    rig.files.write(LOG, '')
    await started(rig)
    rig.files.append(LOG, 'PASS a\n')
    rig.watcher.close()
    expect(rig.closes.count).toBe(1)
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]).toMatchObject({ done: 0 })
  })
})

describe('a watch that is still scanning its backlog', () => {
  test('is not scanned again by a tick that starts meanwhile', async () => {
    const rig = jobRig()
    const base = rig.scan
    const gate: { open: () => void } = { open: () => undefined }
    const opened = new Promise<void>((resolve) => {
      gate.open = resolve
    })
    rig.scan = async (request, grace) => {
      await opened
      return base(request, grace)
    }
    rig.files.write(LOG, 'PASS 1\nPASS 2\nPASS 3\n')
    const watching = started(rig)
    await rig.watcher.tick()
    expect(rig.sent).toEqual([])
    gate.open()
    await watching
    expect(rig.watcher.list()[0]).toMatchObject({ done: 3 })
    await rig.watcher.tick()
    expect(rig.watcher.list()[0]).toMatchObject({ done: 3 })
  })
})
