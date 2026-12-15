import { describe, expect, test } from 'bun:test'
import type { AlarmOp, AlarmOutcome } from '@scherff/protocol'
import { callAlarmTool } from '../src/index'
import { setup, tick } from './support/core'

const TIMEOUT_MS = 7000
const CREATE: AlarmOp = { kind: 'create', when: { in: '30m' }, prompt: 'raise the price' }
const LIST: AlarmOp = { kind: 'list' }
const CREATED_DATA = { kind: 'created', alarm: { id: 'A1', title: 'raise the price', recurrence: 'once', state: 'active' } } as const
const CREATED: AlarmOutcome = { ok: true, data: CREATED_DATA }

function frames(received: { type: string }[]) {
  return received.filter((m) => m.type === 'alarmRequest') as { type: 'alarmRequest'; requestId: string; tag: string; op: AlarmOp }[]
}

describe('create retry on a late hub reply', () => {
  test('a timed out create is asked again with the same request id', async () => {
    const { core, received, clock } = setup({ alarmReplyTimeoutMs: TIMEOUT_MS })
    const pending = core.onAlarm('t1', CREATE)
    await tick()
    clock.advance(TIMEOUT_MS)
    await tick()
    const sent = frames(received)
    expect(sent).toHaveLength(2)
    expect(sent[1]?.requestId).toBe(sent[0]?.requestId)
    expect(sent[1]?.op).toEqual(CREATE)
    void pending
  })

  test('a reply that arrives after the retry resolves the create', async () => {
    const { core, received, clock, hub } = setup({ alarmReplyTimeoutMs: TIMEOUT_MS })
    const pending = core.onAlarm('t1', CREATE)
    await tick()
    clock.advance(TIMEOUT_MS)
    await tick()
    const requestId = frames(received)[0]?.requestId ?? ''
    hub.send({ type: 'alarmReply', requestId, ok: true, data: CREATED_DATA })
    expect(await pending).toEqual(CREATED)
  })

  test('the retries are bounded and the last timeout gives hub_timeout', async () => {
    const { core, received, clock } = setup({ alarmReplyTimeoutMs: TIMEOUT_MS })
    const pending = core.onAlarm('t1', CREATE)
    for (let i = 0; i < 5; i++) {
      await tick()
      clock.advance(TIMEOUT_MS)
    }
    expect(await pending).toEqual({ ok: false, error: { code: 'hub_timeout' } })
    expect(frames(received)).toHaveLength(3)
    expect(new Set(frames(received).map((f) => f.requestId)).size).toBe(1)
  })

  test('two creates never share a request id', async () => {
    const { core, received } = setup({ alarmReplyTimeoutMs: TIMEOUT_MS })
    void core.onAlarm('t1', CREATE)
    void core.onAlarm('t1', CREATE)
    await tick()
    const [a, b] = frames(received)
    expect(a?.requestId).not.toBe(b?.requestId)
  })

  test('other operations are not resent', async () => {
    const { core, received, clock } = setup({ alarmReplyTimeoutMs: TIMEOUT_MS })
    const pending = core.onAlarm('t1', LIST)
    await tick()
    clock.advance(TIMEOUT_MS)
    expect(await pending).toEqual({ ok: false, error: { code: 'hub_timeout' } })
    expect(frames(received)).toHaveLength(1)
  })
})

describe('alarm tool text when the outcome of a create is unknown', () => {
  for (const code of ['hub_timeout', 'hub_offline', 'internal'] as const) {
    test(`${code} on create tells the session the alarm may already exist`, async () => {
      const result = await callAlarmTool(() => Promise.resolve({ ok: false, error: { code } }), { action: 'create', when: { in: '30m' }, prompt: 'x' })
      const text = result.content[0]?.text ?? ''
      expect(result.isError).toBe(true)
      expect(text).toContain(code)
      expect(text).toContain('may already exist')
      expect(text).toContain('list')
      expect(text).not.toMatch(/try again/i)
    })
  }

  test('hub_timeout on a list stays a plain error', async () => {
    const result = await callAlarmTool(() => Promise.resolve({ ok: false, error: { code: 'hub_timeout' } }), { action: 'list' })
    expect(result.content[0]?.text).toBe('hub_timeout')
  })

  test('a definite refusal on create is not turned into a warning', async () => {
    const result = await callAlarmTool(() => Promise.resolve({ ok: false, error: { code: 'alarm_in_past', detail: 'past' } }), {
      action: 'create',
      when: { in: '30m' },
      prompt: 'x',
    })
    expect(result.content[0]?.text).toBe('alarm_in_past: past')
  })
})

describe('internal errors', () => {
  test('an internal refusal with a detail is definite and stays as is', async () => {
    const result = await callAlarmTool(() => Promise.resolve({ ok: false, error: { code: 'internal', detail: 'nope' } }), {
      action: 'create',
      when: { in: '30m' },
      prompt: 'x',
    })
    expect(result.content[0]?.text).toBe('internal: nope')
  })
})
