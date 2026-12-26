import { describe, expect, test } from 'bun:test'
import { BRIDGE_INSTRUCTIONS, BridgeCore, bridgeTools, callBridgeTool, type WebSocketLike } from '../src/index'
import { noop } from './support/sessions'

class FakeWs implements WebSocketLike {
  sent: string[] = []
  onopen: (() => void) | null = null
  onmessage: ((e: { data: unknown }) => void) | null = null
  onclose: ((e?: { code?: number }) => void) | null = null
  onerror: (() => void) | null = null
  send(d: string): void {
    this.sent.push(d)
  }
  close = noop
}

function connected(reply: (sent: Record<string, unknown>) => object) {
  const ws = new FakeWs()
  const core = new BridgeCore({ connect: () => ws, notify: () => Promise.resolve(), tag: 't', cwd: '/x', setTimer: noop })
  core.start()
  ws.onopen?.()
  const origin = ws.send.bind(ws)
  ws.send = (d) => {
    origin(d)
    const sent = JSON.parse(d) as Record<string, unknown>
    if (sent.type === 'send_file' || sent.type === 'handoff' || sent.type === 'alarm' || sent.type === 'job')
      queueMicrotask(() => ws.onmessage?.({ data: JSON.stringify({ id: sent.id, ...reply(sent) }) }))
  }
  return core
}

describe('bridge tools', () => {
  test('no Telegram or phone wording in the instructions or tool descriptions', () => {
    const text = JSON.stringify([BRIDGE_INSTRUCTIONS, bridgeTools])
    expect(text).not.toMatch(/telegram|phone/i)
  })

  test('the instructions explain the delivered attribute', () => {
    expect(BRIDGE_INSTRUCTIONS).toContain('`delivered`')
  })

  test('the tools are send_file, handoff, alarm and the job tools with required paths', () => {
    expect(bridgeTools.map((tool) => tool.name)).toEqual(['send_file', 'handoff', 'alarm', 'watch_job', 'stop_watching_job', 'list_jobs', 'start_job'])
    expect(bridgeTools[0]?.inputSchema.required).toEqual(['path'])
    expect(bridgeTools[1]?.inputSchema.required).toEqual(['note_path'])
  })

  test('send_file reports success and failure text', async () => {
    const ok = connected(() => ({ type: 'send_file_result', ok: true }))
    expect(await callBridgeTool(ok, 'send_file', { path: '/x/a.png' })).toEqual({ content: [{ type: 'text', text: 'sent' }] })
    const bad = connected(() => ({ type: 'send_file_result', ok: false, error: 'cwd_refused' }))
    expect(await callBridgeTool(bad, 'send_file', { path: '/x/a.png' })).toEqual({ content: [{ type: 'text', text: 'not sent: cwd_refused' }], isError: true })
  })

  test('handoff reports the new title', async () => {
    const core = connected(() => ({ type: 'handoff_result', ok: true, title: 'w 2' }))
    expect(await callBridgeTool(core, 'handoff', { note_path: '/x/n.md' })).toEqual({ content: [{ type: 'text', text: 'handed off to w 2' }] })
  })

  test('alarm goes through the bridge and prints the result', async () => {
    const outcome = { ok: true, data: { kind: 'list', alarms: [] } }
    const core = connected(() => ({ type: 'alarm_result', outcome }))
    expect(await callBridgeTool(core, 'alarm', { action: 'list' })).toEqual({ content: [{ type: 'text', text: 'no alarms' }] })
  })

  test('alarm without a bridge connection is hub_offline', async () => {
    const core = new BridgeCore({ connect: () => new FakeWs(), notify: () => Promise.resolve(), tag: 't', cwd: '/x', setTimer: noop })
    expect(await callBridgeTool(core, 'alarm', { action: 'list' })).toEqual({ content: [{ type: 'text', text: 'hub_offline' }], isError: true })
  })

  test('watch_job goes through the bridge and prints the job', async () => {
    const job = {
      id: 'j1',
      tag: 't',
      name: 'm',
      state: 'running',
      done: 0,
      fail: 0,
      diff: 0,
      logPath: '/l',
      silent: false,
      startedAt: 1,
      activityAt: 1,
      updatedAt: 1,
    }
    const outcome = { ok: true, data: { kind: 'watching', job } }
    const core = connected(() => ({ type: 'job_result', outcome }))
    const result = await callBridgeTool(core, 'watch_job', { name: 'm', log_path: '/l' })
    expect(result.isError).toBeUndefined()
    expect(result.content[0]?.text).toContain('job j1 "m"')
  })

  test('a job call without a bridge connection is an error', async () => {
    const core = new BridgeCore({ connect: () => new FakeWs(), notify: () => Promise.resolve(), tag: 't', cwd: '/x', setTimer: noop })
    expect(await callBridgeTool(core, 'list_jobs', {})).toEqual({ content: [{ type: 'text', text: 'session_not_connected' }], isError: true })
  })

  test('an older agent that never answers a job frame ends the call instead of hanging', async () => {
    const timers: (() => void)[] = []
    const ws = new FakeWs()
    const core = new BridgeCore({ connect: () => ws, notify: () => Promise.resolve(), tag: 't', cwd: '/x', setTimer: (fn) => timers.push(fn) })
    core.start()
    ws.onopen?.()
    const pending = callBridgeTool(core, 'list_jobs', {})
    timers.at(-1)?.()
    expect(await pending).toEqual({ content: [{ type: 'text', text: 'not_implemented' }], isError: true })
  })

  test('bad arguments and unknown tools are errors', async () => {
    const core = connected(() => ({}))
    expect(await callBridgeTool(core, 'send_file', {})).toMatchObject({ isError: true })
    expect(await callBridgeTool(core, 'handoff', undefined)).toMatchObject({ isError: true })
    expect(await callBridgeTool(core, 'other', {})).toEqual({ content: [{ type: 'text', text: 'unknown tool other' }], isError: true })
  })
})
