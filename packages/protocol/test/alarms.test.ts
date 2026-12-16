import { describe, expect, test } from 'bun:test'
import { ALARM_PROMPT_MAX, agentToBridgeSchema, bridgeToAgentSchema, decodeAgentToHub, decodeHubToAgent } from '../src/index'

const create = {
  kind: 'create',
  when: { cron: '0 * * * *', timezone: 'Europe/Istanbul' },
  prompt: 'check the build',
  target: { kind: 'new', cwd: '/w/x' },
}
const summary = { id: 'a1', title: 'Build', recurrence: '0 * * * *', state: 'active' }

describe('alarm messages', () => {
  test('alarmRequest create round-trips through decodeAgentToHub', () => {
    const message = { type: 'alarmRequest', requestId: 'r1', tag: 't1', op: create }
    expect(decodeAgentToHub(JSON.stringify(message))).toEqual(message as never)
  })

  test('alarmReply ok and error both decode as hub-to-agent', () => {
    const ok = { type: 'alarmReply', requestId: 'r1', ok: true, data: { kind: 'created', alarm: summary } }
    const error = { type: 'alarmReply', requestId: 'r1', ok: false, error: { code: 'alarm_too_frequent' } }
    expect(decodeHubToAgent(JSON.stringify(ok))).toEqual(ok as never)
    expect(decodeHubToAgent(JSON.stringify(error))).toEqual(error as never)
  })

  test('prompt longer than ALARM_PROMPT_MAX is rejected', () => {
    const op = { ...create, prompt: 'x'.repeat(ALARM_PROMPT_MAX + 1) }
    expect(decodeAgentToHub(JSON.stringify({ type: 'alarmRequest', requestId: 'r1', tag: 't1', op }))).toBeNull()
  })

  test('when with both in and cron is rejected', () => {
    const op = { ...create, when: { in: '10m', cron: '0 * * * *' } }
    expect(decodeAgentToHub(JSON.stringify({ type: 'alarmRequest', requestId: 'r1', tag: 't1', op }))).toBeNull()
  })

  test('bridge alarm and alarm_result frames parse', () => {
    expect(bridgeToAgentSchema.safeParse({ type: 'alarm', id: 'x', op: { kind: 'list' } }).success).toBe(true)
    expect(bridgeToAgentSchema.safeParse({ type: 'alarm', id: 'x', op: { kind: 'cancel' } }).success).toBe(false)
    const outcome = { ok: true, data: { kind: 'list', alarms: [summary] } }
    expect(agentToBridgeSchema.safeParse({ type: 'alarm_result', id: 'x', outcome }).success).toBe(true)
    const failed = { ok: false, error: { code: 'alarm_unknown' } }
    expect(agentToBridgeSchema.safeParse({ type: 'alarm_result', id: 'x', outcome: failed }).success).toBe(true)
  })
})
