import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { chunkUpdate, permissionRequest, waitUntil } from './support/acp'
import { withAcp } from './support/acp-agent'

const asking = { methods: { 'session/prompt': { before: [permissionRequest()] } } }

describe('where a provider session may start', () => {
  test('a launch outside the favorite folders is refused and nothing is spawned', async () => {
    await withAcp({}, {}, async (rig) => {
      const result = await rig.command('launch', { cwd: '/etc', provider: 'gemini' })
      expect(result).toMatchObject({ ok: false, error: { code: 'cwd_refused' } })
      expect(rig.pids()).toHaveLength(0)
    })
  })

  test('a launch in a favorite folder that is not on the disk is refused and nothing is spawned', async () => {
    await withAcp({}, {}, async (rig) => {
      const cwd = join(realpathSync(rig.cwd), 'gone')
      expect(await rig.command('launch', { cwd, provider: 'gemini' })).toMatchObject({ ok: false, error: { code: 'cwd_missing', params: { cwd } } })
      expect(rig.pids()).toHaveLength(0)
    })
  })

  test('a resume outside the favorite folders is refused and nothing is spawned', async () => {
    await withAcp({}, { provider: { resume: true } }, async (rig) => {
      const result = await rig.command('resume', { cwd: '/etc', provider: 'gemini', sessionId: 'fake-session-1' })
      expect(result).toMatchObject({ ok: false, error: { code: 'cwd_refused' } })
      expect(rig.pids()).toHaveLength(0)
    })
  })
})

describe('what the client offers the agent', () => {
  test('initialize declares no file system and no terminal, so the agent does its own file and command work', async () => {
    await withAcp({}, {}, async (rig) => {
      await rig.launch()
      const init = rig.fake.requests('initialize')[0]?.params
      expect(init).toMatchObject({ clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } })
    })
  })

  test('a file or terminal request from the agent is answered method not found and the turn goes on', async () => {
    const script = {
      methods: {
        'session/prompt': {
          before: [
            { request: { method: 'fs/read_text_file', params: { sessionId: 'fake-session-1', path: '/x/a.txt' } } },
            { request: { method: 'terminal/create', params: { sessionId: 'fake-session-1', command: 'ls' } } },
            chunkUpdate('carried on'),
          ],
          result: { stopReason: 'end_turn' },
        },
      },
    }
    await withAcp(script, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await rig.untilHook('Stop')
      const answers = rig.fake.log().filter((e) => e.kind === 'response')
      expect(answers.map((e) => (e.error as { code?: number } | undefined)?.code)).toEqual([-32601, -32601])
      expect(rig.mirrored().some((e) => e.kind === 'text' && e.text === 'carried on')).toBe(true)
    })
  })
})

describe('a permission open while the hub connection drops', () => {
  test('is announced again in the next hello and can still be answered on the new connection, once', async () => {
    await withAcp(asking, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await waitUntil(() => rig.permissions().length === 1)
      const requestId = rig.permissions()[0]?.request_id
      rig.conn.close()
      await waitUntil(() => rig.hub.connections.length === 2 && rig.hub.connections[1]?.of('hello').length === 1)
      const next = rig.hub.connections[1]
      if (next === undefined) throw new Error('no second connection')
      expect(next.of('hello')[0]?.permissions).toMatchObject([
        { tag, request: { request_id: requestId, options: [{ kind: 'allow_once' }, { kind: 'reject_once' }] } },
      ])
      const verdict = (id: string, behavior: string, optionId: string): void => {
        next.send({ type: 'command', requestId: id, name: 'verdict', args: { tag, requestId, behavior, optionId } })
      }
      verdict('v1', 'allow', 'allow_once')
      await waitUntil(() => next.of('result').some((m) => m.requestId === 'v1'))
      verdict('v2', 'deny', 'reject_once')
      await waitUntil(() => next.of('result').some((m) => m.requestId === 'v2'))
      expect(next.of('result').every((m) => m.ok)).toBe(true)
      await waitUntil(() => next.of('sessionEvent').some((m) => m.event.kind === 'hook' && m.event.hook.hook_event_name === 'Stop'))
      const answers = rig.fake.log().filter((e) => e.kind === 'response')
      expect(answers).toHaveLength(1)
      expect(answers[0]?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'allow_once' } })
    })
  })
})

describe('transcript sync for a session that has no Claude transcript', () => {
  test('an offset request for a provider session id sends no transcript lines and breaks nothing', async () => {
    await withAcp({}, {}, async (rig) => {
      const tag = await rig.launch()
      rig.conn.send({ type: 'transcriptOffsets', offsets: [{ sessionId: 'fake-session-1', offset: 0 }] })
      expect((await rig.command('inbound', { tag, text: 'still works' })).ok).toBe(true)
      await rig.untilHook('Stop')
      expect(rig.conn.of('transcriptAppend')).toEqual([])
    })
  })
})
