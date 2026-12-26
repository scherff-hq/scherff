import { describe, expect, test } from 'bun:test'
import {
  JOB_COMMAND_MAX,
  JOB_ID_MAX,
  JOB_NAME_MAX,
  JOB_TAG_MAX,
  JOB_PATTERN_MAX,
  agentToBridgeSchema,
  bridgeToAgentSchema,
  decodeAgentToHub,
  decodeHubToAgent,
  jobOpSchema,
  jobResultSchema,
  jobTicketReplySchema,
  jobTicketRequestSchema,
} from '../src/index'

const snapshot = {
  id: 'j1',
  tag: 't1',
  name: 'build matrix',
  state: 'running',
  done: 8,
  fail: 1,
  diff: 0,
  total: 23,
  current: 'linux-arm64',
  logPath: '/w/build.log',
  silent: false,
  startedAt: 1000,
  activityAt: 2000,
  updatedAt: 2000,
}

const watch = {
  kind: 'watch',
  name: 'build matrix',
  logPath: '/w/build.log',
  pid: 4242,
  total: 23,
  patterns: { done: '^PASS', fail: '^FAIL', diff: '^DIFF', current: '^RUN (\\S+)' },
  resultPath: '/w/result.json',
  silenceMinutes: 20,
}

describe('job messages', () => {
  test('jobUpdate round-trips through decodeAgentToHub', () => {
    const message = { type: 'jobUpdate', job: snapshot }
    expect(decodeAgentToHub(JSON.stringify(message))).toEqual(message as never)
  })

  test('a snapshot from a newer agent with extra fields still decodes', () => {
    const message = { type: 'jobUpdate', job: { ...snapshot, later: true } }
    expect(decodeAgentToHub(JSON.stringify(message))).not.toBeNull()
  })

  test('an unknown state is rejected so an old hub drops it like any unknown message', () => {
    expect(decodeAgentToHub(JSON.stringify({ type: 'jobUpdate', job: { ...snapshot, state: 'paused' } }))).toBeNull()
  })

  test('a snapshot with an id or a tag over the limit is rejected', () => {
    expect(decodeAgentToHub(JSON.stringify({ type: 'jobUpdate', job: { ...snapshot, id: 'x'.repeat(JOB_ID_MAX + 1) } }))).toBeNull()
    expect(decodeAgentToHub(JSON.stringify({ type: 'jobUpdate', job: { ...snapshot, tag: 'x'.repeat(JOB_TAG_MAX + 1) } }))).toBeNull()
    expect(decodeAgentToHub(JSON.stringify({ type: 'jobUpdate', job: { ...snapshot, id: 'x'.repeat(JOB_ID_MAX) } }))).not.toBeNull()
  })

  test('hubToAgent never carries jobs', () => {
    expect(decodeHubToAgent(JSON.stringify({ type: 'jobUpdate', job: snapshot }))).toBeNull()
  })

  test('bridge job frames parse and reject bad ops', () => {
    expect(bridgeToAgentSchema.safeParse({ type: 'job', id: 'x', op: watch }).success).toBe(true)
    expect(bridgeToAgentSchema.safeParse({ type: 'job', id: 'x', op: { kind: 'list' } }).success).toBe(true)
    expect(bridgeToAgentSchema.safeParse({ type: 'job', id: 'x', op: { kind: 'stop' } }).success).toBe(false)
    expect(bridgeToAgentSchema.safeParse({ type: 'job', id: 'x', op: { ...watch, name: 'x'.repeat(JOB_NAME_MAX + 1) } }).success).toBe(false)
    expect(bridgeToAgentSchema.safeParse({ type: 'job', id: 'x', op: { ...watch, patterns: { done: 'x'.repeat(JOB_PATTERN_MAX + 1) } } }).success).toBe(false)
    expect(bridgeToAgentSchema.safeParse({ type: 'job', id: 'x', op: { ...watch, total: 0 } }).success).toBe(false)
    expect(bridgeToAgentSchema.safeParse({ type: 'job', id: 'x', op: { ...watch, extra: 1 } }).success).toBe(false)
  })

  test('job_result carries ok and error outcomes', () => {
    const ok = { ok: true, data: { kind: 'watching', job: snapshot } }
    const list = { ok: true, data: { kind: 'list', jobs: [snapshot] } }
    const failed = { ok: false, error: { code: 'job_unknown' } }
    for (const outcome of [ok, list, failed]) expect(agentToBridgeSchema.safeParse({ type: 'job_result', id: 'x', outcome }).success).toBe(true)
  })

  test('a list can say that the hub jobs could not be read', () => {
    const data = { kind: 'list', jobs: [snapshot], hubError: { code: 'hub_offline' } }
    expect(jobResultSchema.parse(data)).toEqual<unknown>(data)
    expect(jobResultSchema.parse({ kind: 'list', jobs: [] })).toEqual({ kind: 'list', jobs: [] })
  })
})

const start = { kind: 'start', name: 'train', command: 'make all' }
const parses = (op: object): boolean => jobOpSchema.safeParse(op).success

describe('start op', () => {
  test('takes exactly one of command and transfer', () => {
    const transfer = { from: '/a', to: 'box:/b' }
    expect(parses(start)).toBe(true)
    expect(parses({ kind: 'start', name: 'copy', transfer })).toBe(true)
    expect(parses({ ...start, transfer })).toBe(false)
    expect(parses({ kind: 'start', name: 'train' })).toBe(false)
    expect(parses({ kind: 'start', name: 'copy', transfer, total: 3 })).toBe(false)
  })

  test('limits the command and takes the optional fields', () => {
    expect(parses({ ...start, host: 'user@10.0.0.2', cwd: '/w', total: 3, silenceMinutes: 5 })).toBe(true)
    expect(parses({ ...start, command: '' })).toBe(false)
    expect(parses({ ...start, command: 'x'.repeat(JOB_COMMAND_MAX + 1) })).toBe(false)
    expect(parses({ ...start, extra: 1 })).toBe(false)
  })

  test('refuses a host that ssh could read as an option or a command', () => {
    for (const host of ['-oProxyCommand=x', '', 'a b', 'a;b', 'x'.repeat(256)]) expect(parses({ ...start, host })).toBe(false)
    for (const host of ['box', 'me@box.local', 'fe80::1', '_a-b']) expect(parses({ ...start, host })).toBe(true)
  })

  test('reaches the agent over the bridge and answers started', () => {
    expect(bridgeToAgentSchema.safeParse({ type: 'job', id: 'x', op: start }).success).toBe(true)
    expect(jobResultSchema.safeParse({ kind: 'started', id: 'j1', name: 'train', logPath: '~/.scherff-jobs/j1/log', host: 'box' }).success).toBe(true)
  })
})

describe('snapshot of a job that reports itself', () => {
  test('carries the optional fields', () => {
    const job = { ...snapshot, exitCode: 3, reason: 'lost', unreachable: true, host: 'box', transfer: { bytes: 1, total: 2, rate: 0.5 } }
    expect(decodeAgentToHub(JSON.stringify({ type: 'jobUpdate', job }))).toEqual({ type: 'jobUpdate', job } as never)
    expect(decodeAgentToHub(JSON.stringify({ type: 'jobUpdate', job: { ...job, reason: 'other' } }))).toBeNull()
    expect(decodeAgentToHub(JSON.stringify({ type: 'jobUpdate', job: { ...job, transfer: { bytes: -1, total: 2, rate: 0 } } }))).toBeNull()
  })
})

describe('job tickets', () => {
  const request = (op: object) => ({ type: 'jobTicketRequest', requestId: 'r1', tag: 't1', op })

  test('requests travel from the agent to the hub only', () => {
    for (const op of [{ kind: 'open', name: 'train', host: 'box', total: 2, silenceMinutes: 5 }, { kind: 'list' }, { kind: 'stop', id: 'j1' }]) {
      expect(decodeAgentToHub(JSON.stringify(request(op)))).toEqual(request(op) as never)
      expect(decodeHubToAgent(JSON.stringify(request(op)))).toBeNull()
    }
    expect(jobTicketRequestSchema.safeParse(request({ kind: 'open', name: 'train', host: '-x' })).success).toBe(false)
    expect(jobTicketRequestSchema.safeParse(request({ kind: 'open', name: 'train', command: 'x' })).success).toBe(false)
  })

  test('replies travel from the hub to the agent only', () => {
    const replies = [
      { ok: true, data: { kind: 'opened', id: 'j1', token: 'secret' } },
      { ok: true, data: { kind: 'list', jobs: [snapshot] } },
      { ok: true, data: { kind: 'stopped', job: snapshot } },
      { ok: false, error: { code: 'job_ended' } },
    ].map((body) => ({ type: 'jobTicketReply', requestId: 'r1', ...body }))
    for (const reply of replies) {
      expect(jobTicketReplySchema.safeParse(reply).success).toBe(true)
      expect(decodeHubToAgent(JSON.stringify(reply))).not.toBeNull()
      expect(decodeAgentToHub(JSON.stringify(reply))).toBeNull()
    }
  })

  test('the new error codes are known', () => {
    for (const code of ['job_start_failed', 'job_no_curl', 'job_hub_unreachable', 'job_ssh_failed', 'job_ended']) {
      expect(jobTicketReplySchema.safeParse({ type: 'jobTicketReply', requestId: 'r', ok: false, error: { code } }).success).toBe(true)
    }
  })
})
