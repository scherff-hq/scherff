import { afterEach, describe, expect, test } from 'bun:test'
import type { JobOp, JobOutcome, JobSnapshot } from '@scherff/protocol'
import { join } from 'node:path'
import { bridgeTools, callJobTool, handoffTools, jobTools, jobText, postJobOp, toJobOp } from '../src/index'
import { localEvents } from '../src/agent/local-events'
import type { AgentParts } from '../src/agent/parts'
import { openBridge, postJson, setupApi, stopApis, waitFor } from './support/local'
import { cleanupDirs, tempDir } from './support/sessions'

afterEach(() => {
  stopApis()
  cleanupDirs()
})

const snapshot: JobSnapshot = {
  id: 'j1',
  tag: 't1',
  name: 'matrix',
  state: 'running',
  done: 8,
  fail: 1,
  diff: 2,
  total: 23,
  current: 'linux-arm64',
  logPath: '/w/build.log',
  silent: false,
  startedAt: 1,
  activityAt: 2,
  updatedAt: 3,
}

const watching: JobOutcome = { ok: true, data: { kind: 'watching', job: snapshot } }

describe('toJobOp', () => {
  test('watch_job maps every argument and groups the patterns', () => {
    expect(
      toJobOp('watch_job', {
        name: 'matrix',
        log_path: '/w/build.log',
        pid: 4242,
        total: 23,
        done_pattern: '^PASS',
        fail_pattern: '^FAIL',
        diff_pattern: '^DIFF',
        current_pattern: '^RUN (\\S+)',
        result_path: '/w/result.json',
        silence_minutes: 20,
      }),
    ).toEqual({
      kind: 'watch',
      name: 'matrix',
      logPath: '/w/build.log',
      pid: 4242,
      total: 23,
      patterns: { done: '^PASS', fail: '^FAIL', diff: '^DIFF', current: '^RUN (\\S+)' },
      resultPath: '/w/result.json',
      silenceMinutes: 20,
    })
  })

  test('only name and log_path are required and no patterns means no patterns key', () => {
    expect(toJobOp('watch_job', { name: 'x', log_path: '/l' })).toEqual({ kind: 'watch', name: 'x', logPath: '/l' })
    expect(typeof toJobOp('watch_job', { name: 'x' })).toBe('string')
    expect(typeof toJobOp('watch_job', { log_path: '/l' })).toBe('string')
  })

  test('stop_watching_job needs an id and list_jobs takes nothing', () => {
    expect(toJobOp('stop_watching_job', { id: 'j1' })).toEqual({ kind: 'stop', id: 'j1' })
    expect(typeof toJobOp('stop_watching_job', {})).toBe('string')
    expect(toJobOp('list_jobs', {})).toEqual({ kind: 'list' })
    expect(toJobOp('list_jobs', undefined)).toEqual({ kind: 'list' })
  })

  test('unknown keys and out of range values are errors', () => {
    expect(typeof toJobOp('watch_job', { name: 'x', log_path: '/l', extra: 1 })).toBe('string')
    expect(typeof toJobOp('watch_job', { name: 'x', log_path: '/l', total: 0 })).toBe('string')
    expect(typeof toJobOp('nope', {})).toBe('string')
  })
})

describe('callJobTool', () => {
  test('watch_job prints the id so the session can pass it on', async () => {
    const seen: JobOp[] = []
    const result = await callJobTool(
      (op) => {
        seen.push(op)
        return Promise.resolve(watching)
      },
      'watch_job',
      { name: 'matrix', log_path: '/w/build.log' },
    )
    expect(seen).toHaveLength(1)
    expect(result.isError).toBeUndefined()
    expect(result.content[0]?.text).toContain('job j1 "matrix"')
    expect(result.content[0]?.text).toContain('8 / 23 done')
  })

  test('list prints one line per job or no jobs', () => {
    expect(jobText({ kind: 'list', jobs: [] })).toBe('no jobs')
    expect(jobText({ kind: 'list', jobs: [snapshot, { ...snapshot, id: 'j2', state: 'died', total: undefined }] }).split('\n')).toHaveLength(2)
    expect(jobText({ kind: 'stopped', job: { ...snapshot, state: 'stopped' } })).toContain('stopped')
  })

  test('a refusal is an error with code and detail', async () => {
    const result = await callJobTool(() => Promise.resolve({ ok: false, error: { code: 'job_bad_pattern', detail: 'done' } }), 'watch_job', {
      name: 'x',
      log_path: '/l',
    })
    expect(result).toEqual({ content: [{ type: 'text', text: 'job_bad_pattern: done' }], isError: true })
  })

  test('bad arguments never reach the runner', async () => {
    let called = false
    const result = await callJobTool(
      () => {
        called = true
        return Promise.resolve(watching)
      },
      'watch_job',
      {},
    )
    expect(called).toBe(false)
    expect(result.isError).toBe(true)
  })
})

describe('job tool listing', () => {
  test('the bridge and the handoff server list the three job tools', () => {
    expect(jobTools.map((t) => t.name)).toEqual(['watch_job', 'stop_watching_job', 'list_jobs'])
    for (const tool of jobTools) {
      expect(bridgeTools).toContain(tool)
      expect(handoffTools('t1')).toContain(tool)
    }
  })

  test('watch_job describes that the agent keeps watching after the session ends', () => {
    expect(jobTools[0]?.description).toMatch(/after this session/i)
    expect(jobTools[0]?.inputSchema.required).toEqual(['name', 'log_path'])
  })
})

describe('job over the local api', () => {
  test('a job frame on the bridge socket reaches onJob and the outcome comes back', async () => {
    const seen: unknown[] = []
    const { endpoint } = await setupApi({
      onJob: (tag, op) => {
        seen.push([tag, op])
        return Promise.resolve(watching)
      },
    })
    const { ws, received } = await openBridge(endpoint, 't1')
    ws.send(JSON.stringify({ type: 'job', id: 'x1', op: { kind: 'list' } }))
    await waitFor(() => received.some((m) => m.type === 'job_result'))
    expect(seen).toEqual([['t1', { kind: 'list' }]])
    expect(received.find((m) => m.type === 'job_result')).toEqual({ type: 'job_result', id: 'x1', outcome: watching })
    ws.close()
  })

  test('without a handler the bridge answers not_implemented', async () => {
    const { endpoint } = await setupApi()
    const { ws, received } = await openBridge(endpoint, 't1')
    ws.send(JSON.stringify({ type: 'job', id: 'x1', op: { kind: 'list' } }))
    await waitFor(() => received.some((m) => m.type === 'job_result'))
    expect(received.find((m) => m.type === 'job_result')).toEqual({ type: 'job_result', id: 'x1', outcome: { ok: false, error: { code: 'not_implemented' } } })
    ws.close()
  })

  test('POST /job is the same for the stdio server', async () => {
    const { endpoint } = await setupApi({ onJob: () => Promise.resolve(watching) })
    const res = await postJson(endpoint, '/job', { tag: 't1', op: { kind: 'list' } })
    expect(await res.json()).toEqual(watching)
    const bad = await postJson(endpoint, '/job', { tag: 't1', op: { kind: 'stop' } })
    expect(bad.status).toBe(400)
  })
})

describe('job errors', () => {
  test('an older daemon that has no /job route is reported as not_implemented', async () => {
    const socketPath = join(tempDir(), 'old.sock')
    const server = Bun.serve({ unix: socketPath, fetch: () => new Response('not found', { status: 404 }) })
    try {
      expect(await postJobOp(socketPath, 't1', { kind: 'list' })).toEqual({ ok: false, error: { code: 'not_implemented' } })
    } finally {
      await server.stop(true)
    }
  })

  test('a watcher that throws turns into a rejected promise, never a synchronous throw', async () => {
    const parts = {
      failure: () => () => undefined,
      jobs: {
        watch: () => {
          throw new Error('EISDIR')
        },
      },
    } as unknown as AgentParts
    const events = localEvents(
      parts,
      () => undefined as never,
      () => undefined as never,
    )
    const outcome = await Promise.resolve(events.onJob?.('t1', { kind: 'watch', name: 'x', logPath: '/x' })).then(
      () => 'resolved',
      (e: unknown) => (e as Error).message,
    )
    expect(outcome).toBe('EISDIR')
  })
})
