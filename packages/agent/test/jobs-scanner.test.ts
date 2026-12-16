import { afterEach, describe, expect, test } from 'bun:test'
import type { JobRig } from './support/jobs'
import { jobRig } from './support/jobs'
import { WorkerLineScanner } from '../src/index'

const A = '/w/slow.log'
const B = '/w/other.log'
const CATASTROPHIC = `${'a'.repeat(40)}!`
const SLOW = '^(a+)+$'
const PATTERNS = { done: `${SLOW}|^PASS`, fail: `${SLOW}|^FAIL`, diff: `${SLOW}|^DIFF`, current: `${SLOW}|^RUN (\\S+)` }
const WARM_GRACE_MS = 10_000
const TICK_LIMIT_MS = 4000

const scanners: WorkerLineScanner[] = []

afterEach(() => {
  for (const scanner of scanners.splice(0)) scanner.close()
})

async function realRig(): Promise<JobRig> {
  const rig = jobRig({ scanBudgetMs: 100, scanGraceMs: 250 })
  const scanner = new WorkerLineScanner()
  scanners.push(scanner)
  await scanner.scan({ patterns: PATTERNS, lines: ['PASS warm'], maxLineChars: 100, budgetMs: 0 }, WARM_GRACE_MS)
  rig.scan = (request, grace) => scanner.scan(request, grace)
  return rig
}

describe('the real scanning worker', () => {
  test('counts lines like the synchronous scan', async () => {
    const scanner = new WorkerLineScanner()
    scanners.push(scanner)
    const result = await scanner.scan(
      { patterns: { done: '^PASS', fail: '^FAIL', current: '^RUN (\\S+)' }, lines: ['RUN a', 'PASS a', 'FAIL b'], maxLineChars: 100, budgetMs: 1000 },
      WARM_GRACE_MS,
    )
    expect(result).toEqual({ done: 1, fail: 1, diff: 0, processed: 3, current: 'a' })
  })

  test('a catastrophic pattern on one line is cut off at the budget and the worker is replaced', async () => {
    const scanner = new WorkerLineScanner()
    scanners.push(scanner)
    const started = performance.now()
    const slow = await scanner.scan({ patterns: PATTERNS, lines: [CATASTROPHIC], maxLineChars: 100, budgetMs: 100 }, 250)
    expect(slow).toBeUndefined()
    expect(performance.now() - started).toBeLessThan(TICK_LIMIT_MS)
    const next = await scanner.scan({ patterns: PATTERNS, lines: ['PASS 1'], maxLineChars: 100, budgetMs: 100 }, WARM_GRACE_MS)
    expect(next).toMatchObject({ done: 1, processed: 1 })
  })

  test('a closed scanner refuses new work', async () => {
    const scanner = new WorkerLineScanner()
    scanner.close()
    const error = await scanner.scan({ patterns: PATTERNS, lines: ['PASS'], maxLineChars: 100, budgetMs: 100 }, 100).then(
      () => undefined,
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(Error)
  })

  test('a job with a catastrophic line is skipped after two timeouts while another job keeps advancing', async () => {
    const rig = await realRig()
    rig.files.write(A, `PASS 1\n${CATASTROPHIC}\nPASS 2\n`)
    rig.files.write(B, '')
    await rig.watcher.watch('t1', { kind: 'watch', name: 'slow', logPath: A, patterns: PATTERNS })
    await rig.watcher.watch('t1', { kind: 'watch', name: 'other', logPath: B, patterns: PATTERNS })
    rig.files.append(B, 'PASS x\nPASS y\n')
    const doneOf = (name: string): number | undefined => rig.watcher.list().find((job) => job.name === name)?.done
    for (let i = 0; i < 4; i += 1) {
      const started = performance.now()
      await rig.watcher.tick()
      expect(performance.now() - started).toBeLessThan(TICK_LIMIT_MS)
    }
    expect(doneOf('other')).toBe(2)
    expect(doneOf('slow')).toBe(2)
    expect(rig.store.jobs.find((job) => job.name === 'slow')).toMatchObject({ skippedLines: 1, offset: `PASS 1\n${CATASTROPHIC}\nPASS 2\n`.length })
    expect(rig.failures).toHaveLength(1)
  })
})
