import { describe, expect, test } from 'bun:test'
import type { AlarmOp, AlarmOutcome } from '@scherff/protocol'
import { setup, tick } from './support/core'

const ALARM_REPLY_TIMEOUT_MS = 7000
const LIST: AlarmOp = { kind: 'list' }
const EMPTY: AlarmOutcome = { ok: true, data: { kind: 'list', alarms: [] } }

function alarmRequests(received: { type: string }[]) {
  return received.filter((m) => m.type === 'alarmRequest') as { type: 'alarmRequest'; requestId: string; tag: string; op: AlarmOp }[]
}

describe('alarm requests', () => {
  test('request resolves on the matching reply', async () => {
    const { core, received, hub } = setup({ alarmReplyTimeoutMs: ALARM_REPLY_TIMEOUT_MS })
    const pending = core.onAlarm('t1', LIST)
    await tick()
    const [sent] = alarmRequests(received)
    expect(sent).toMatchObject({ tag: 't1', op: LIST })
    hub.send({ type: 'alarmReply', requestId: 'other', ok: true, data: { kind: 'list', alarms: [] } })
    hub.send({ type: 'alarmReply', requestId: sent?.requestId ?? '', ok: true, data: { kind: 'list', alarms: [] } })
    expect(await pending).toEqual(EMPTY)
  })

  test('an error reply resolves to the error outcome', async () => {
    const { core, received, hub } = setup({ alarmReplyTimeoutMs: ALARM_REPLY_TIMEOUT_MS })
    const pending = core.onAlarm('t1', LIST)
    await tick()
    hub.send({ type: 'alarmReply', requestId: alarmRequests(received)[0]?.requestId ?? '', ok: false, error: { code: 'alarm_unknown', detail: 'no' } })
    expect(await pending).toEqual({ ok: false, error: { code: 'alarm_unknown', detail: 'no' } })
  })

  test('timeout resolves hub_timeout after alarmReplyTimeoutMs', async () => {
    const { core, clock } = setup({ alarmReplyTimeoutMs: ALARM_REPLY_TIMEOUT_MS })
    const pending = core.onAlarm('t1', LIST)
    clock.advance(ALARM_REPLY_TIMEOUT_MS - 1)
    let settled = false
    void pending.then(() => {
      settled = true
    })
    await tick()
    expect(settled).toBe(false)
    clock.advance(1)
    expect(await pending).toEqual({ ok: false, error: { code: 'hub_timeout' } })
  })

  test('link drop resolves hub_offline', async () => {
    const { core, pair } = setup({ alarmReplyTimeoutMs: ALARM_REPLY_TIMEOUT_MS })
    const pending = core.onAlarm('t1', LIST)
    await tick()
    pair.hub.close()
    expect(await pending).toEqual({ ok: false, error: { code: 'hub_offline' } })
  })

  test('without a link the request is hub_offline', async () => {
    const { core, pair } = setup({ alarmReplyTimeoutMs: ALARM_REPLY_TIMEOUT_MS })
    pair.hub.close()
    await tick()
    expect(await core.onAlarm('t1', LIST)).toEqual({ ok: false, error: { code: 'hub_offline' } })
  })
})
