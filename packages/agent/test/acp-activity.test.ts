import { describe, expect, test } from 'bun:test'
import type { AgentToHub } from '@scherff/protocol'
import { chunkUpdate, permissionRequest, thoughtUpdate, waitUntil } from './support/acp'
import { withAcp, type AcpRig } from './support/acp-agent'

const update = (body: object) => ({ notify: { method: 'session/update', params: { sessionId: 'fake-session-1', update: body } } })

const toolCall = (id: string, title: string, extra: object = {}) =>
  update({ sessionUpdate: 'tool_call', toolCallId: id, title, kind: 'execute', status: 'pending', ...extra })

const toolDone = (id: string, status: string, text: string) =>
  update({ sessionUpdate: 'tool_call_update', toolCallId: id, status, content: [{ type: 'content', content: { type: 'text', text } }] })

type Term = Extract<AgentToHub, { type: 'termData' | 'termEnd' }>

const ESC = String.fromCharCode(27)

const plain = (text: string): string => text.replace(new RegExp(`${ESC}\\[[0-9;?]*[a-zA-Z]`, 'g'), '')

const streamed = (rig: AcpRig, streamId: string): string =>
  rig.conn
    .of('termData')
    .filter((m: Term) => m.streamId === streamId)
    .map((m) => ('data' in m ? m.data : ''))
    .join('')

async function open(rig: AcpRig, tag: string, streamId: string) {
  const result = await rig.command('termOpen', { tag, streamId })
  if (!result.ok) throw new Error('termOpen failed')
  return result.data as { snapshot: string; readOnly?: boolean; cols: number; rows: number }
}

describe('activity view of an ACP session', () => {
  test('declares the activity capability and not the terminal one', async () => {
    await withAcp({}, {}, (rig) => {
      const hello = rig.conn.of('hello')[0]
      const gemini = hello?.providers.find((p) => p.id === 'gemini')
      expect(gemini?.capabilities.activity).toBe(true)
      expect(gemini?.capabilities.terminal).toBe(false)
    })
  })

  test('opening shows the history rendered so far, then streams the rest, read-only', async () => {
    const script = {
      methods: {
        'session/prompt': [
          {
            before: [
              thoughtUpdate('pondering'),
              chunkUpdate('Hello '),
              toolCall('t1', 'Run ls', { rawInput: { command: 'ls -la' }, locations: [{ path: '/work/a.txt' }] }),
              toolDone('t1', 'completed', 'a.txt\nb.txt'),
              chunkUpdate('there'),
            ],
            result: { stopReason: 'end_turn' },
          },
          { before: [chunkUpdate('second')], result: { stopReason: 'end_turn' } },
        ],
      },
    }
    await withAcp(script, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'list files' })
      await rig.untilHook('Stop')
      const view = await open(rig, tag, 's1')
      expect(view.readOnly).toBe(true)
      for (const part of ['list files', 'pondering', 'Hello ', 'Run ls', '$ ls -la', '/work/a.txt', 'a.txt', 'b.txt', 'completed', 'there', 'turn ended'])
        expect(plain(view.snapshot)).toContain(part)
      expect(view.snapshot).not.toContain('second')
      await rig.command('inbound', { tag, text: 'again' })
      await rig.untilHook('Stop', 2)
      await waitUntil(() => streamed(rig, 's1').includes('second'))
      const live = streamed(rig, 's1')
      expect(live).toContain('again')
      expect(live).not.toContain('pondering')
    })
  })

  test('strips escape sequences and control characters from the provider and from tool output', async () => {
    const hostile = 'a\x1b]0;owned\x07b\x1b[2Jc\x1b[31md\re\x08f\x00g\u009b2Jh‮i'
    const script = {
      methods: {
        'session/prompt': {
          before: [chunkUpdate(hostile), toolCall('t1', `ti\x1b[1mtle`), toolDone('t1', 'failed', hostile), thoughtUpdate(hostile)],
          result: { stopReason: 'end_turn' },
        },
      },
    }
    await withAcp(script, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: hostile })
      await rig.untilHook('Stop')
      const { snapshot } = await open(rig, tag, 's1')
      expect(snapshot).toContain('abcdefghi')
      expect(snapshot).toContain('title')
      const ours = plain(snapshot)
      expect(ours).not.toContain(ESC)
      expect(ours).not.toContain('owned')
      const stray = Array.from(ours).filter(
        (ch) => ch !== '\r' && ch !== '\n' && (ch.charCodeAt(0) < 0x20 || (ch.charCodeAt(0) >= 0x7f && ch.charCodeAt(0) <= 0x9f)),
      )
      expect(stray).toEqual([])
      expect(ours.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/)
    })
  })

  test('shows the permission request and its outcome, errors and the end of the session', async () => {
    const script = { methods: { 'session/prompt': { before: [permissionRequest()], result: { stopReason: 'end_turn' } } } }
    await withAcp(script, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await waitUntil(() => rig.permissions().length === 1)
      const view = await open(rig, tag, 's1')
      expect(plain(view.snapshot)).toContain('? permission Run ls')
      expect(plain(view.snapshot)).toContain('allow_once | reject_once')
      await rig.command('verdict', { tag, requestId: rig.permissions()[0]?.request_id, behavior: 'allow', optionId: 'allow_once' })
      await rig.untilHook('Stop')
      await waitUntil(() => streamed(rig, 's1').includes('turn ended'))
      const text = streamed(rig, 's1')
      expect(plain(text)).toContain('→ allow_once')
      await rig.command('stop', { tag })
      await waitUntil(() => rig.conn.of('termEnd').some((m) => m.streamId === 's1'))
      expect(streamed(rig, 's1')).toContain('session ended')
    })
  })

  test('input is not accepted, closing detaches, and an unknown tag has nothing to show', async () => {
    await withAcp({}, {}, async (rig) => {
      const tag = await rig.launch()
      await open(rig, tag, 's1')
      const input = await rig.command('termInput', { streamId: 's1', data: 'rm -rf /\r' })
      expect(input.ok && input.data).toEqual({ ok: false })
      expect((await rig.command('termClose', { streamId: 's1' })).ok).toBe(true)
      const after = await rig.command('termOpen', { tag: 'nope', streamId: 's2' })
      expect(after.ok && after.data).toEqual({ noPane: true })
    })
  })

  test('only the recent history is kept for a long session', async () => {
    const lines = Array.from({ length: 4000 }, (_, i) => chunkUpdate(`line number ${String(i)} ${'x'.repeat(60)}\n`))
    await withAcp({ methods: { 'session/prompt': { before: lines, result: { stopReason: 'end_turn' } } } }, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'flood' })
      await rig.untilHook('Stop')
      const { snapshot } = await open(rig, tag, 's1')
      expect(snapshot.length).toBeLessThan(300_000)
      expect(snapshot).toContain('line number 3999')
      expect(snapshot).not.toContain('line number 0 ')
      expect(snapshot).not.toContain('flood')
    })
  })
})
