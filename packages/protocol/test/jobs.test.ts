import { describe, expect, test } from 'bun:test'
import {
  JOB_ID_MAX,
  JOB_NAME_MAX,
  JOB_TAG_MAX,
  JOB_PATTERN_MAX,
  agentToBridgeSchema,
  bridgeToAgentSchema,
  decodeAgentToHub,
  decodeHubToAgent,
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
})
