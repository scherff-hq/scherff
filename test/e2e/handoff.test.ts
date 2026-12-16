import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, setDefaultTimeout } from 'bun:test'
import { encodeCwd } from '@scherff/agent'
import { until } from '../../packages/core/test/support/helpers'
import { eachStore } from '../../packages/core/test/support/stores'
import { cleanupDirs } from '../../packages/agent/test/support/sessions'
import { git, repos } from './git'
import type { Repos } from './git'
import { appendTranscript, assistantLine, SID, WRAPPER, world } from './support'
import type { AgentRig, World } from './support'

function readOrUndefined(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

setDefaultTimeout(30_000)

async function macReturns(w: World, mac: AgentRig, srv: AgentRig, r: Repos): Promise<void> {
  const ctx = w.adapter.ctx
  if (ctx === undefined) throw new Error('adapter not started')
  const back = await w.agent('MacBook', {
    favorites: [{ label: 'demo', path: r.mac, repo: r.remote }],
    home: mac.home,
    root: mac.userHome.replace(/\/home$/, ''),
  })
  await until(async () => (await ctx.dashboard()).machines.some((m) => m.id === back.config.machineId && m.online))
  await Bun.sleep(200)
  const sessions = (await w.conversations()).filter((c) => c.kind === 'session' && c.sessionId === SID)
  expect(sessions.map((c) => c.machineId)).toEqual([srv.config.machineId])
  expect(readFileSync(join(r.mac, 'app.txt'), 'utf8')).toBe('v3 unsaved\n')
}

eachStore('an offline handoff moves the conversation to the other machine and the old machine never takes it back', async (env) => {
  const r = await repos()
  const w = await world(env, { config: { machineGraceSeconds: 1 } })
  try {
    const mac = await w.agent('MacBook', { favorites: [{ label: 'demo', path: r.mac, repo: r.remote }] })
    const srv = await w.agent('Server', { favorites: [{ label: 'demo', path: r.srv, repo: r.remote }] })
    const { conversation, bridge, base, path } = await w.openSession(mac, 't1', r.mac, { name: 'feat' })
    const copy = join(env.home, 'transcripts', mac.config.machineId, `${SID}.jsonl`)
    appendTranscript(path, [assistantLine('tests passed', r.mac)])
    await mac.hook({ ...base, hook_event_name: 'Stop' })
    await until(() => readOrUndefined(copy) === readFileSync(path, 'utf8'))
    writeFileSync(join(r.mac, 'app.txt'), 'v2\n')
    await git(r.mac, 'commit', '-q', '-am', 'second')
    await git(r.mac, 'push', '-q', 'origin', 'HEAD:main')
    const pushed = await git(r.mac, 'rev-parse', 'HEAD')
    writeFileSync(join(r.mac, 'app.txt'), 'v3 unsaved\n')
    expect(bridge.got).toEqual([])

    await mac.stop()
    await until(async () => (await w.adapter.ctx?.dashboard())?.machines.some((m) => m.id === mac.config.machineId && !m.online) === true)
    await until(async () => (await w.messages(conversation.id)).some((m) => m.blocks.some((b) => b.type === 'notice' && b.code === 'machine_offline')))
    const result = await w.act({ type: 'session.handoff', conversationId: conversation.id, target: srv.config.machineId, mode: 'offline' })
    expect(result).toEqual({ ok: true })

    const placed = join(srv.userHome, '.claude', 'projects', encodeCwd(r.srv), `${SID}.jsonl`)
    const lines = readFileSync(placed, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { cwd: string; message?: { content: { text: string }[] } })
    expect(lines.every((l) => l.cwd === r.srv)).toBe(true)
    expect(lines.at(-1)?.message?.content[0]?.text).toBe('tests passed')
    expect(await git(r.srv, 'rev-parse', 'HEAD')).toBe(pushed)
    expect(readFileSync(join(r.srv, 'app.txt'), 'utf8')).toBe('v2\n')
    expect(await git(r.srv, 'status', '--porcelain')).toBe('')
    const launched = srv.execs.find((c) => c[1] === 'new-session')
    if (launched === undefined) throw new Error('target never launched')
    expect(launched.slice(launched.indexOf(WRAPPER))).toEqual([WRAPPER, '--resume', SID, '-n', 'feat'])
    const tagB = launched.find((c) => c.startsWith('SCHERFF_TAG='))?.slice('SCHERFF_TAG='.length)
    if (tagB === undefined) throw new Error('no tag')

    const resumed = await srv.bridge(tagB, r.srv, 5151)
    await srv.hook({ tag: tagB, pid: 5151, hook_event_name: 'SessionStart', source: 'resume', session_id: SID, cwd: r.srv, transcript_path: placed })
    await until(async () => (await w.conversations()).find((c) => c.id === conversation.id)?.machineId === srv.config.machineId)
    const ctx = w.adapter.ctx
    if (ctx === undefined) throw new Error('adapter not started')
    await srv.hook({ tag: tagB, pid: 5151, hook_event_name: 'Stop', session_id: SID, cwd: r.srv, transcript_path: placed })
    await until(async () => (await ctx.dashboard()).sessions.some((s) => s.conversationId === conversation.id && s.status === 'idle'))
    expect(await ctx.send({ type: 'userMessage', conversationId: conversation.id, text: 'continue on the server' })).toMatchObject({ ok: true })
    await until(() => resumed.got.length === 1)
    expect(resumed.got[0]).toEqual({ type: 'inbound', text: 'continue on the server' })

    await macReturns(w, mac, srv, r)
  } finally {
    await w.stop()
    cleanupDirs()
  }
})
