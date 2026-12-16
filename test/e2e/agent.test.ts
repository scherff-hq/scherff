import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { until } from '../../packages/core/test/support/helpers'
import { eachStore } from '../../packages/core/test/support/stores'
import { cleanupDirs } from '../../packages/agent/test/support/sessions'
import { appendTranscript, assistantLine, SID, startAgent, world } from './support'
import type { World } from './support'

const CWD = '/x/demo'

async function permissionOf(w: World, conversationId: string) {
  let found: { permissionId: string; buttons: { id: string; action: { type: string; verdict?: string } }[] } | undefined
  await until(async () => {
    for (const message of await w.messages(conversationId)) {
      const block = message.blocks.find((b) => b.type === 'permission')
      if (block?.type === 'permission') {
        found = { permissionId: block.permissionId, buttons: message.actions.flat() }
        return true
      }
    }
    return false
  })
  if (found === undefined) throw new Error('no permission message')
  return found
}

async function withWorld(env: Parameters<typeof world>[0], fn: (w: World) => Promise<void>): Promise<void> {
  const w = await world(env)
  try {
    await fn(w)
  } finally {
    await w.stop()
    cleanupDirs()
  }
}

eachStore('a hello session becomes a claude conversation owned by its machine', async (env) => {
  await withWorld(env, async (w) => {
    const rig = await w.agent('MacBook', { favorites: [{ label: 'demo', path: CWD }] })
    const { conversation } = await w.openSession(rig, 't1', CWD)
    expect(conversation).toMatchObject({ kind: 'session', provider: 'claude', machineId: rig.config.machineId, sessionId: SID, cwd: CWD, status: 'open' })
    await until(async () => (await w.adapter.ctx?.dashboard())?.sessions.some((s) => s.conversationId === conversation.id && s.provider === 'claude') === true)
    await until(() => w.events('conversation.opened').some((e) => e.type === 'conversation.opened' && e.conversation.id === conversation.id))
  })
})

eachStore('a user message reaches the bridge as inbound and stays out of other sessions', async (env) => {
  await withWorld(env, async (w) => {
    const rig = await w.agent('MacBook')
    const other = await rig.bridge('t2', '/x/other', 777, { name: 'other' })
    const { conversation, bridge } = await w.openSession(rig, 't1', CWD)
    const ctx = w.adapter.ctx
    if (ctx === undefined) throw new Error('adapter not started')
    await until(async () => (await ctx.dashboard()).sessions.some((s) => s.conversationId === conversation.id && s.status === 'idle'))
    expect(await ctx.send({ type: 'userMessage', conversationId: conversation.id, text: 'run the tests' })).toMatchObject({ ok: true })
    await until(() => bridge.got.length === 1)
    expect(bridge.got[0]).toEqual({ type: 'inbound', text: 'run the tests' })
    await Bun.sleep(100)
    expect(other.got).toEqual([])
  })
})

eachStore('a permission request round-trips through the hub to the bridge', async (env) => {
  await withWorld(env, async (w) => {
    const rig = await w.agent('MacBook')
    const { conversation, bridge } = await w.openSession(rig, 't1', CWD)
    bridge.ws.send(JSON.stringify({ type: 'permission_request', request_id: 'perm1', tool_name: 'Bash', description: 'bun test', input_preview: 'bun test' }))
    const permission = await permissionOf(w, conversation.id)
    const allow = permission.buttons.find((b) => b.action.verdict === 'allow')
    if (allow === undefined) throw new Error('no allow button')
    const ctx = w.adapter.ctx
    if (ctx === undefined) throw new Error('adapter not started')
    expect(await ctx.send({ type: 'invokeAction', actionId: allow.id })).toEqual({ ok: true })
    await until(() => bridge.got.some((m) => m.type === 'verdict'))
    expect(bridge.got.find((m) => m.type === 'verdict')).toEqual({ type: 'verdict', request_id: 'perm1', behavior: 'allow' })
    const states = (await w.messages(conversation.id)).flatMap((m) => m.blocks).flatMap((b) => (b.type === 'permission' ? [b.state] : []))
    expect(states).toEqual(['allowed'])
  })
})

eachStore('stopping the hub keeps open permission cards open for the next start', async (env) => {
  const w = await world(env)
  try {
    const rig = await w.agent('MacBook')
    const { conversation, bridge } = await w.openSession(rig, 't1', CWD)
    bridge.ws.send(JSON.stringify({ type: 'permission_request', request_id: 'perm1', tool_name: 'Bash', description: 'bun test', input_preview: 'bun test' }))
    await permissionOf(w, conversation.id)
    await w.core.stop()
    const reopened = await env.open()
    const rows = await reopened.interactions.all()
    expect(rows.map((r) => r.state)).toEqual(['open'])
    const states = (await reopened.messages.page(conversation.id, { limit: 50 }))
      .flatMap((m) => m.blocks)
      .flatMap((b) => (b.type === 'permission' ? [b.state] : []))
    expect(states).toEqual(['open'])
  } finally {
    await w.stop()
    cleanupDirs()
  }
})

eachStore('after an agent restart the transcript copy continues from the hub offset without duplicates', async (env) => {
  await withWorld(env, async (w) => {
    const issued = await w.machine('MacBook')
    const first = await startAgent({ id: issued.id, name: 'MacBook', token: issued.token, port: w.port }, w.track)
    const { base, path } = await w.openSession(first, 't1', CWD)
    const copy = join(env.home, 'transcripts', issued.id, `${SID}.jsonl`)
    appendTranscript(path, [assistantLine('one', CWD)])
    await first.hook({ ...base, hook_event_name: 'Stop' })
    await until(() => existsSync(copy) && readFileSync(copy, 'utf8') === readFileSync(path, 'utf8'))
    await first.stop()
    await until(async () => (await w.adapter.ctx?.dashboard())?.machines.some((m) => m.id === issued.id && !m.online) === true)
    appendTranscript(path, [assistantLine('two', CWD), assistantLine('three', CWD)])
    const second = await startAgent(
      { id: issued.id, name: 'MacBook', token: issued.token, port: w.port, home: first.home, root: first.userHome.replace(/\/home$/, '') },
      w.track,
    )
    await second.bridge('t1', CWD, 4242)
    await second.hook({ ...base, hook_event_name: 'SessionStart', source: 'resume' })
    await second.hook({ ...base, hook_event_name: 'Stop' })
    await until(() => readFileSync(copy, 'utf8') === readFileSync(path, 'utf8'))
    const lines = readFileSync(copy, 'utf8').trim().split('\n')
    expect(lines.filter((l) => l.includes('"one"')).length).toBe(1)
    expect(lines.filter((l) => l.includes('"three"')).length).toBe(1)
  })
})

eachStore('one Stop hook leaves exactly one done notice in the conversation', async (env) => {
  await withWorld(env, async (w) => {
    const rig = await w.agent('MacBook')
    const { conversation, base } = await w.openSession(rig, 't1', CWD)
    await rig.hook({ ...base, hook_event_name: 'Stop' })
    const doneCount = async (): Promise<number> =>
      (await w.messages(conversation.id)).filter((m) => m.blocks.some((b) => b.type === 'notice' && b.code === 'done')).length
    await until(async () => (await doneCount()) >= 1)
    await rig.hook({ ...base, hook_event_name: 'SessionEnd', reason: 'provider_exited', exit_code: 1 })
    await until(async () => (await w.messages(conversation.id)).some((m) => m.blocks.some((b) => b.type === 'notice' && b.code === 'provider_exited')))
    expect(await doneCount()).toBe(1)
  })
})
