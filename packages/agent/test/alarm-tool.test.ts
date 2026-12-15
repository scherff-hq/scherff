import { afterEach, describe, expect, test } from 'bun:test'
import type { AlarmOp, AlarmOutcome } from '@scherff/protocol'
import { alarmText, alarmTool, bridgeTools, callAlarmTool, handoffTools, toAlarmOp } from '../src/index'
import { baseEvents, openBridge, postJson, setupApi, stopApis, waitFor } from './support/local'

afterEach(stopApis)

const created = {
  ok: true,
  data: {
    kind: 'created',
    alarm: {
      id: 'A1',
      title: 'ping',
      recurrence: '0 * * * *',
      state: 'active',
      nextRunAt: 1,
      nextRunLocal: '2026-12-15 09:00 Europe/Berlin',
      timezone: 'Europe/Berlin',
    },
  },
} satisfies AlarmOutcome

describe('toAlarmOp', () => {
  test('tool create maps new_session and when', () => {
    const op = toAlarmOp({
      action: 'create',
      when: { cron: '0 * * * *', timezone: 'Europe/Berlin' },
      prompt: 'check',
      title: 'ping',
      notify: false,
      new_session: { cwd: '/x', machine_id: 'srv', provider: 'claude', account_id: 'a', name: 'n' },
    })
    expect(op).toEqual({
      kind: 'create',
      when: { cron: '0 * * * *', timezone: 'Europe/Berlin' },
      prompt: 'check',
      title: 'ping',
      notify: false,
      target: { kind: 'new', cwd: '/x', machineId: 'srv', provider: 'claude', accountId: 'a', name: 'n' },
    })
  })

  test('create without new_session omits the target', () => {
    expect(toAlarmOp({ action: 'create', when: { in: '30m' }, prompt: 'check' })).toEqual({ kind: 'create', when: { in: '30m' }, prompt: 'check' })
  })

  test('tool with no action is an error', () => {
    expect(typeof toAlarmOp({})).toBe('string')
    expect(typeof toAlarmOp(undefined)).toBe('string')
  })

  test('create without when or prompt, and cancel without id, are errors', () => {
    expect(toAlarmOp({ action: 'create', prompt: 'x' })).toContain('when')
    expect(toAlarmOp({ action: 'create', when: { in: '1m' } })).toContain('prompt')
    expect(toAlarmOp({ action: 'cancel' })).toContain('id')
  })

  test('list, cancel, pause and resume map directly', () => {
    expect(toAlarmOp({ action: 'list' })).toEqual({ kind: 'list' })
    expect(toAlarmOp({ action: 'pause', id: 'A1' })).toEqual({ kind: 'pause', id: 'A1' })
  })

  test('unknown keys are rejected', () => {
    expect(typeof toAlarmOp({ action: 'list', extra: 1 })).toBe('string')
  })
})

describe('callAlarmTool', () => {
  test('create renders the id, title, recurrence and next run', async () => {
    const seen: AlarmOp[] = []
    const result = await callAlarmTool(
      (op) => {
        seen.push(op)
        return Promise.resolve(created)
      },
      { action: 'create', when: { cron: '0 * * * *' }, prompt: 'check' },
    )
    expect(seen).toHaveLength(1)
    expect(result).toEqual({ content: [{ type: 'text', text: 'alarm A1 "ping" 0 * * * *, next run 2026-12-15 09:00 Europe/Berlin' }] })
  })

  test('list prints one line per alarm or no alarms', () => {
    expect(alarmText({ kind: 'list', alarms: [] })).toBe('no alarms')
    const alarm = created.data.alarm
    expect(alarmText({ kind: 'list', alarms: [alarm, alarm] }).split('\n')).toHaveLength(2)
    expect(alarmText({ kind: 'done', alarm: { ...alarm, state: 'paused' } })).toBe('alarm A1 paused')
  })

  test('a refusal is an error with code and detail', async () => {
    const result = await callAlarmTool(() => Promise.resolve({ ok: false, error: { code: 'alarm_unknown', detail: 'No such alarm' } }), { action: 'list' })
    expect(result).toEqual({ content: [{ type: 'text', text: 'alarm_unknown: No such alarm' }], isError: true })
  })

  test('bad arguments never reach the runner', async () => {
    let called = false
    const result = await callAlarmTool(() => {
      called = true
      return Promise.resolve(created)
    }, {})
    expect(called).toBe(false)
    expect(result.isError).toBe(true)
  })
})

describe('alarm tool listing', () => {
  test('bridge tools and the handoff server list alarm', () => {
    expect(bridgeTools).toContain(alarmTool)
    expect(handoffTools('t1')).toContain(alarmTool)
    expect(handoffTools(undefined)).toEqual([])
  })

  test('the description names no number and no minimum interval value', () => {
    expect(alarmTool.description).not.toMatch(/\d/)
  })
})

describe('POST /alarm', () => {
  test('POST /alarm with a bad body returns 400', async () => {
    const { endpoint } = await setupApi(baseEvents({ onAlarm: () => Promise.resolve(created) }))
    expect((await postJson(endpoint, '/alarm', { tag: 't1' })).status).toBe(400)
    expect((await postJson(endpoint, '/alarm', { tag: 't1', op: { kind: 'nope' } })).status).toBe(400)
    expect((await postJson(endpoint, '/alarm', { tag: 't1', op: { kind: 'list' }, extra: 1 })).status).toBe(400)
  })

  test('POST /alarm reaches onAlarm and returns the outcome', async () => {
    const seen: unknown[] = []
    const { endpoint } = await setupApi({
      onAlarm: (tag, op) => {
        seen.push([tag, op])
        return Promise.resolve(created)
      },
    })
    const r = await postJson(endpoint, '/alarm', { tag: 't1', op: { kind: 'list' } })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual(created)
    expect(seen).toEqual([['t1', { kind: 'list' }]])
  })

  test('without onAlarm the outcome is not_implemented', async () => {
    const { endpoint } = await setupApi()
    const r = await postJson(endpoint, '/alarm', { tag: 't1', op: { kind: 'list' } })
    expect(await r.json()).toEqual({ ok: false, error: { code: 'not_implemented' } })
  })
})

describe('alarm over the bridge socket', () => {
  test('an alarm frame reaches onAlarm and the outcome comes back as alarm_result', async () => {
    const seen: unknown[] = []
    const { endpoint } = await setupApi({
      onAlarm: (tag, op) => {
        seen.push([tag, op])
        return Promise.resolve(created)
      },
    })
    const { ws, received } = await openBridge(endpoint, 't1')
    ws.send(JSON.stringify({ type: 'alarm', id: 'x1', op: { kind: 'list' } }))
    await waitFor(() => received.some((m) => m.type === 'alarm_result'))
    expect(received.find((m) => m.type === 'alarm_result')).toEqual({ type: 'alarm_result', id: 'x1', outcome: created })
    expect(seen).toEqual([['t1', { kind: 'list' }]])
    ws.close()
  })
})
