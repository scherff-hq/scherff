import { afterEach, describe, expect, test } from 'bun:test'
import { JOB_LIST_MAX, type JobOp, type JobOutcome, type JobSnapshot, type JobTicketOp } from '@scherff/protocol'
import { join } from 'node:path'
import { bridgeTools, callJobTool, handoffTools, jobTools, jobText, localEndpoint, postJobOp, toJobOp } from '../src/index'
import { localEvents } from '../src/agent/local-events'
import type { AgentParts } from '../src/agent/parts'
import type { AgentCore } from '../src/core/agent-core'
import type { JobTicketOutcome } from '../src/core/job-tickets'
import { runAgent } from './support/agent-run'
import { startHubDouble } from './support/hub-double'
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

  test('start_job maps every argument', () => {
    expect(toJobOp('start_job', { name: 'train', command: 'make', host: 'me@box', cwd: '/w', total: 3, silence_minutes: 5 })).toEqual({
      kind: 'start',
      name: 'train',
      command: 'make',
      host: 'me@box',
      cwd: '/w',
      total: 3,
      silenceMinutes: 5,
    })
    expect(toJobOp('start_job', { name: 'x', command: 'true' })).toEqual({ kind: 'start', name: 'x', command: 'true' })
    expect(typeof toJobOp('start_job', { name: 'x' })).toBe('string')
    expect(typeof toJobOp('start_job', { name: 'x', command: 'true', host: '-oProxyCommand=x' })).toBe('string')
    const transfer = { from: '/a', to: 'box:/b' }
    expect(toJobOp('start_job', { name: 'x', transfer })).toEqual({ kind: 'start', name: 'x', transfer })
    expect(typeof toJobOp('start_job', { name: 'x', command: 'true', transfer })).toBe('string')
    expect(typeof toJobOp('start_job', { name: 'x' })).toBe('string')
    expect(typeof toJobOp('start_job', { name: 'x', transfer: { from: '/a' } })).toBe('string')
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

  test('a started job says where it runs and where its log is', () => {
    const started = { kind: 'started' as const, id: 'j9', name: 'train', logPath: '~/.scherff-jobs/j9/log' }
    expect(jobText(started)).toBe('job j9 "train" started, log ~/.scherff-jobs/j9/log')
    expect(jobText({ ...started, host: 'box' })).toBe('job j9 "train" started on box, log ~/.scherff-jobs/j9/log')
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
  test('start_job is marked as running arbitrary commands', () => {
    const tool = jobTools.find((t) => t.name === 'start_job')
    expect(tool?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: true })
    expect(tool?.inputSchema.required).toEqual(['name'])
    expect(Object.keys(tool?.inputSchema.properties ?? {})).toEqual(['name', 'command', 'transfer', 'host', 'cwd', 'total', 'silence_minutes'])
  })

  test('the bridge and the handoff server list the four job tools', () => {
    expect(jobTools.map((t) => t.name)).toEqual(['watch_job', 'stop_watching_job', 'list_jobs', 'start_job'])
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

describe('jobs the hub watches', () => {
  const remote: JobSnapshot = { ...snapshot, id: 'h1', name: 'train', host: 'box' }

  function events(hubAnswer: (op: JobTicketOp) => JobTicketOutcome, local: JobSnapshot[] = [snapshot]) {
    const asked: [string, JobTicketOp][] = []
    const parts = {
      failure: () => () => undefined,
      jobs: {
        list: () => local,
        stop: (id: string) => (id === 'j1' ? { ok: true, data: { kind: 'stopped', job: snapshot } } : { ok: false, error: { code: 'job_unknown' } }),
      },
    } as unknown as AgentParts
    const core = {
      onJobTicket: (tag: string, op: JobTicketOp) => {
        asked.push([tag, op])
        return Promise.resolve(hubAnswer(op))
      },
    } as unknown as AgentCore
    const made = localEvents(
      parts,
      () => core,
      () => undefined as never,
    )
    return { asked, run: (op: JobOp) => made.onJob?.('t1', op) }
  }

  test('list_jobs adds the hub jobs to the local ones', async () => {
    const { run } = events(() => ({ ok: true, data: { kind: 'list', jobs: [remote] } }))
    expect(await run({ kind: 'list' })).toEqual({ ok: true, data: { kind: 'list', jobs: [remote, snapshot] } })
  })

  test('list_jobs keeps the newest hub jobs when there are too many', async () => {
    const jobs = Array.from({ length: JOB_LIST_MAX }, (_, i) => ({ ...remote, id: `h${String(i)}` }))
    const { run } = events(() => ({ ok: true, data: { kind: 'list', jobs } }))
    expect(await run({ kind: 'list' })).toEqual({ ok: true, data: { kind: 'list', jobs: [...jobs.slice(0, -1), snapshot] } })
  })

  test.each(['hub_offline', 'hub_timeout'] as const)('list_jobs shows the local ones and says the hub could not be read: %s', async (code) => {
    const { run } = events(() => ({ ok: false, error: { code } }))
    const outcome = await run({ kind: 'list' })
    expect(outcome).toEqual({ ok: true, data: { kind: 'list', jobs: [snapshot], hubError: { code } } })
    const text = outcome?.ok === true ? jobText(outcome.data) : ''
    expect(text).toContain('job j1 "matrix"')
    expect(text).toContain(`the jobs the hub watches could not be read: ${code}`)
  })

  test('a list without local jobs does not claim there are none when the hub was not read', () => {
    const text = jobText({ kind: 'list', jobs: [], hubError: { code: 'hub_timeout', detail: 'slow' } })
    expect(text).toBe('no jobs watched on this machine\nthe jobs the hub watches could not be read: hub_timeout: slow')
  })

  test('stop_watching_job tries the local watcher first and the hub second', async () => {
    const { run, asked } = events(() => ({ ok: true, data: { kind: 'stopped', job: remote } }))
    expect(await run({ kind: 'stop', id: 'j1' })).toMatchObject({ ok: true, data: { job: { id: 'j1' } } })
    expect(asked).toEqual([])
    expect(await run({ kind: 'stop', id: 'h1' })).toEqual({ ok: true, data: { kind: 'stopped', job: remote } })
    expect(asked).toEqual([['t1', { kind: 'stop', id: 'h1' }]])
  })
})

describe('job tickets over the hub link', () => {
  async function linked() {
    const hub = startHubDouble({ answerTickets: false })
    const run = await runAgent(hub)
    await waitFor(() => hub.connections[0]?.open === true)
    const bridge = await openBridge(localEndpoint(run.home), 'tag-a')
    const stop = async () => {
      bridge.ws.close()
      await run.stop()
      hub.stop()
    }
    return { hub, bridge, stop }
  }

  test('the agent asks the hub and hands its answer back', async () => {
    const { hub, bridge, stop } = await linked()
    try {
      bridge.ws.send(JSON.stringify({ type: 'job', id: 'x1', op: { kind: 'stop', id: 'h1' } }))
      await waitFor(() => (hub.connections[0]?.of('jobTicketRequest').length ?? 0) > 0)
      const request = hub.connections[0]?.of('jobTicketRequest')[0]
      expect(request).toMatchObject({ tag: 'tag-a', op: { kind: 'stop', id: 'h1' } })
      hub.connections[0]?.send({ type: 'jobTicketReply', requestId: request?.requestId, ok: false, error: { code: 'job_unknown' } })
      await waitFor(() => bridge.received.some((m) => m.type === 'job_result'))
      expect(bridge.received.find((m) => m.type === 'job_result')).toMatchObject({ outcome: { ok: false, error: { code: 'job_unknown' } } })
    } finally {
      await stop()
    }
  })
})
