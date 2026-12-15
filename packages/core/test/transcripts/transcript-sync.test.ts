import { afterEach, expect } from 'bun:test'
import { existsSync, readdirSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { SID, SID2, entry, jl, session, transcriptRig } from './support'

const cleanups: (() => void)[] = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

const DAY = 24 * 60 * 60 * 1000

eachStore('a hello gets the stored offset for connected and recently active sessions only', async (env) => {
  const r = await transcriptRig(env, cleanups)
  r.transcripts.store.append('mac', SID2, 0, [entry(1)])
  const now = env.clock.now()
  const OLD = 'aaaaaaaa-0000-4000-8000-000000000000'
  r.connect('mac', [
    session('t1', SID, { connected: true }),
    session('t2', SID2, { connected: false, status: 'ended', lastSeen: now - 1000 }),
    session('t3', OLD, { connected: false, status: 'ended', lastSeen: now - 61 * DAY }),
    session('t4', 'x'.repeat(130), { connected: true }),
    session('t5', 'gemini-session_1', { connected: true }),
    session('t6', 'gemini:session/1', { connected: true }),
  ])
  await until(() => r.offsets('mac').length > 0)
  expect(r.offsets('mac')).toEqual([
    [
      { sessionId: SID, offset: 0 },
      { sessionId: SID2, offset: Buffer.byteLength(jl([entry(1)])) },
      { sessionId: 'gemini-session_1', offset: 0 },
    ],
  ])
})

eachStore('with retention days null every session with an id is asked for', async (env) => {
  const r = await transcriptRig(env, cleanups, { retentionDays: null })
  r.connect('mac', [session('t3', SID, { connected: false, status: 'ended', lastSeen: 1 })])
  await until(() => r.offsets('mac').length > 0)
  expect(r.offsets('mac')).toEqual([[{ sessionId: SID, offset: 0 }]])
})

eachStore('appended lines are stored, an overlapping resend is skipped and a gap asks for a resend once', async (env) => {
  const r = await transcriptRig(env, cleanups)
  r.connect('mac', [session('t1', SID)])
  await until(() => r.offsets('mac').length === 1)
  r.append('mac', SID, 0, [entry(1), entry(2)])
  await until(() => r.copy('mac') !== '')
  r.append('mac', SID, 0, [entry(1), entry(2), entry(3)])
  await until(() => r.copy('mac') === jl([entry(1), entry(2), entry(3)]))
  r.append('mac', SID, 0, [entry(1)])
  const stored = Buffer.byteLength(jl([entry(1), entry(2), entry(3)]))
  r.append('mac', SID, 5000, [entry(99)])
  await until(() => r.offsets('mac').length === 2)
  expect(r.offsets('mac')[1]).toEqual([{ sessionId: SID, offset: stored }])
  r.append('mac', SID, 6000, [entry(98)])
  r.append('mac', SID, 7000, [entry(97)])
  r.append('mac', SID, 0, [entry(1)])
  await Bun.sleep(30)
  expect(r.offsets('mac')).toHaveLength(2)
  expect(r.copy('mac')).toBe(jl([entry(1), entry(2), entry(3)]))
})

eachStore('a reset from the agent archives the hub copy and stores the new one', async (env) => {
  const r = await transcriptRig(env, cleanups)
  r.connect('mac', [session('t1', SID)])
  await until(() => r.offsets('mac').length === 1)
  r.append('mac', SID, 0, [entry(1, 50), entry(2, 50)])
  await until(() => r.copy('mac') !== '')
  r.append('mac', SID, 0, [entry(7)], true)
  await until(() => r.copy('mac') === jl([entry(7)]))
})

eachStore('a full copy is logged once and never asked for again', async (env) => {
  const r = await transcriptRig(env, cleanups, { limits: { maxSessionBytes: 200 } })
  r.connect('mac', [session('t1', SID)])
  await until(() => r.offsets('mac').length === 1)
  r.append('mac', SID, 0, [entry(1, 150), entry(2, 150)])
  await Bun.sleep(30)
  expect(r.copy('mac')).toBe('')
  r.append('mac', SID, 0, [entry(3, 400)])
  r.append('mac', SID, 9999, [entry(4)])
  await Bun.sleep(30)
  expect(r.logged.map(String).filter((m) => m.includes('size cap'))).toHaveLength(1)
  expect(r.offsets('mac')).toHaveLength(1)
  r.agents.mac?.side.close()
  await until(() => !r.links.isOnline('mac'))
  r.connect('mac', [session('t1', SID)])
  await Bun.sleep(30)
  expect(r.offsets('mac')).toEqual([])
})

eachStore('a copy that was full is asked for again once a sweep has freed space', async (env) => {
  const r = await transcriptRig(env, cleanups, { limits: { maxSessionBytes: 200 } })
  r.connect('mac', [session('t1', SID)])
  await until(() => r.offsets('mac').length === 1)
  r.append('mac', SID, 0, [entry(1, 100)])
  await until(() => r.copy('mac') !== '')
  r.append('mac', SID, 0, [entry(2, 150)], true)
  await Bun.sleep(30)
  expect(r.logged.map(String).filter((m) => m.includes('size cap'))).toHaveLength(1)
  const dir = join(r.transcripts.store.dir, 'mac')
  for (const name of readdirSync(dir)) {
    if (name.endsWith('.jsonl') && name !== `${SID}.jsonl`)
      utimesSync(join(dir, name), (env.clock.now() - 61 * DAY) / 1000, (env.clock.now() - 61 * DAY) / 1000)
  }
  await r.store.sweep(env.clock.now())
  r.agents.mac?.side.close()
  await until(() => !r.links.isOnline('mac'))
  r.connect('mac', [session('t1', SID)])
  await until(() => r.offsets('mac').length === 1)
})

eachStore('a new session after connect gets its offset on its first hook, subagent and ended hooks do not', async (env) => {
  const r = await transcriptRig(env, cleanups)
  r.connect('mac', [])
  await Bun.sleep(20)
  expect(r.offsets('mac')).toEqual([])
  const send = (kind: string, hook: Record<string, unknown>) =>
    r.agents.mac?.send({ type: 'sessionEvent', event: { kind, hook: { tag: 't1', cwd: '/w/demo', ...hook } } } as never)
  send('hook', { hook_event_name: 'PreToolUse', session_id: SID2, agent_id: 'sub1' })
  send('hook', { hook_event_name: 'SessionEnd', session_id: SID2 })
  await Bun.sleep(30)
  expect(r.offsets('mac')).toEqual([])
  send('hook', { hook_event_name: 'SessionStart', session_id: SID })
  await until(() => r.offsets('mac').length === 1)
  expect(r.offsets('mac')[0]).toEqual([{ sessionId: SID, offset: 0 }])
  send('hook', { hook_event_name: 'UserPromptSubmit', session_id: SID })
  await Bun.sleep(30)
  expect(r.offsets('mac')).toHaveLength(1)
})

eachStore('a bridge session that connects asks for its offset', async (env) => {
  const r = await transcriptRig(env, cleanups)
  r.connect('mac', [])
  await Bun.sleep(10)
  r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: session('t5', SID2) } })
  await until(() => r.offsets('mac').length === 1)
  expect(r.offsets('mac')[0]).toEqual([{ sessionId: SID2, offset: 0 }])
})

eachStore('a reconnect asks again from the stored offset and keeps nothing for a machine that left', async (env) => {
  const r = await transcriptRig(env, cleanups)
  r.connect('mac', [session('t1', SID)])
  await until(() => r.offsets('mac').length === 1)
  r.append('mac', SID, 0, [entry(1)])
  await until(() => r.copy('mac') !== '')
  r.agents.mac?.side.close()
  await until(() => !r.links.isOnline('mac'))
  r.connect('mac', [session('t1', SID)])
  await until(() => r.offsets('mac').length === 1)
  expect(r.offsets('mac')[0]).toEqual([{ sessionId: SID, offset: Buffer.byteLength(jl([entry(1)])) }])
})

eachStore('lines for an invalid session id or from a machine without a hello are ignored', async (env) => {
  const r = await transcriptRig(env, cleanups)
  r.connect('mac', [])
  await Bun.sleep(10)
  r.append('mac', '../escape', 0, [entry(1)])
  r.append('mac', 'a/b', 0, [entry(1)])
  await Bun.sleep(30)
  expect(existsSync(join(r.dir, 'transcripts', 'mac'))).toBe(false)
  expect(r.offsets('mac')).toEqual([])
})

eachStore('the flush barrier asks for the stored offset and reports the final one', async (env) => {
  const r = await transcriptRig(env, cleanups)
  const lines = [entry(1), entry(2, 3000), entry(3)]
  r.connect(
    'mac',
    [session('t1', SID)],
    {},
    {
      transcriptResend: (args: { fromOffset: number }) => {
        r.append('mac', SID, args.fromOffset, lines)
        return { offset: Buffer.byteLength(jl(lines)) }
      },
    },
  )
  await until(() => r.offsets('mac').length === 1)
  expect(await r.transcripts.flushTranscript('mac', SID)).toEqual({ offset: Buffer.byteLength(jl(lines)), complete: true })
  expect(r.copy('mac')).toBe(jl(lines))
  const sent = r.agents.mac?.received.filter((m) => (m as { type: string; name?: string }).name === 'transcriptResend') ?? []
  expect(sent).toHaveLength(1)
})

eachStore('a flush that did not reach the offset the agent reports is not complete', async (env) => {
  const r = await transcriptRig(env, cleanups)
  r.connect('mac', [session('t1', SID)], {}, { transcriptResend: () => ({ offset: 500 }) })
  await until(() => r.offsets('mac').length === 1)
  expect(await r.transcripts.flushTranscript('mac', SID)).toEqual({ offset: 500, complete: false })
})

eachStore('a flush of an invalid id rejects without asking the agent and an offline machine rejects', async (env) => {
  const r = await transcriptRig(env, cleanups)
  r.connect('mac', [session('t1', SID)], {}, { transcriptResend: () => ({ offset: 0 }) })
  await until(() => r.offsets('mac').length === 1)
  let failure = ''
  await r.transcripts.flushTranscript('mac', '../x').catch((e: unknown) => {
    failure = String(e)
  })
  expect(failure).toContain('invalid transcript')
  let offline = ''
  await r.transcripts.flushTranscript('srv', SID).catch((e: unknown) => {
    offline = String(e)
  })
  expect(offline).toContain('offline')
  expect(r.agents.mac?.received.filter((m) => (m as { name?: string }).name === 'transcriptResend')).toEqual([])
})

eachStore('the transcript sweep runs with the store sweep', async (env) => {
  const r = await transcriptRig(env, cleanups)
  r.transcripts.store.append('mac', SID, 0, ['{"a":1}'])
  const file = r.transcripts.store.path('mac', SID) ?? ''
  const old = (env.clock.now() - 61 * DAY) / 1000
  utimesSync(file, old, old)
  await r.store.sweep(env.clock.now())
  expect(existsSync(file)).toBe(false)
})
