import { expect } from 'bun:test'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { assistantLine, cleanState, dirtyState, HEAD, REMOTE, userLine, world } from './support'

eachStore('a clean pushed session is offered one confirm button after the hub copy is flushed and the source repo read', async (env) => {
  const w = await world(env)
  expect(await w.act()).toEqual({ ok: true })
  expect(await w.notices()).toEqual([{ code: 'handoff_confirm', params: { name: 'Server' } }])
  const rows = await w.buttons()
  expect(rows).toHaveLength(1)
  expect(rows[0]).toHaveLength(1)
  expect(rows[0]?.[0]?.action).toEqual({ type: 'session.handoff', conversationId: w.conversation, target: 'srv', mode: 'confirm' })
  expect(rows[0]?.[0]?.label).toEqual({ code: 'handoff_confirmYes' })
  expect(w.order).toEqual(['mac:flush', 'mac:prepare'])
  expect(w.received).toEqual([])
})

eachStore('a folder that is not a git repository gets the confirm offer too', async (env) => {
  const w = await world(env, { state: { repo: false } })
  await w.act()
  expect(await w.codes()).toEqual(['handoff_confirm'])
})

eachStore('dirty and unpushed work offers the WIP, WIP with untracked and plain choices and lists the untracked files', async (env) => {
  const w = await world(env, { state: { ...dirtyState, pushed: false, untracked: ['new.ts', 'old.ts'], untrackedCount: 2 } })
  await w.act()
  expect(await w.notices()).toEqual([
    { code: 'handoff_dirty', params: { count: 2 } },
    { code: 'handoff_unpushed', params: { branch: 'main' } },
    { code: 'handoff_untracked' },
    { code: 'handoff_plainNote' },
  ])
  const message = (await w.messages()).at(-1)
  expect(message?.blocks.find((b) => b.type === 'code')).toEqual({ type: 'code', text: '• new.ts\n• old.ts' })
  const rows = await w.buttons()
  expect(rows.map((r) => r[0]?.label)).toEqual([{ code: 'handoff_wip' }, { code: 'handoff_wipUntracked' }, { code: 'handoff_plain' }])
  expect(rows.map((r) => (r[0]?.action as { mode?: string }).mode)).toEqual(['wip', 'wipUntracked', 'plain'])
})

eachStore('the untracked list shows the names the agent capped and says how many more there are', async (env) => {
  const names = Array.from({ length: 20 }, (_, i) => `weights/w${String(i)}.pt`)
  const w = await world(env, { state: { ...cleanState, clean: false, untracked: names, untrackedCount: 23 } })
  await w.act()
  expect(await w.notices()).toEqual([{ code: 'handoff_untracked' }, { code: 'handoff_more', params: { count: 3 } }, { code: 'handoff_plainNote' }])
  const rows = await w.buttons()
  expect(rows.map((r) => r[0]?.label)).toEqual([{ code: 'handoff_wipUntracked' }, { code: 'handoff_plain' }])
  const code = (await w.messages()).at(-1)?.blocks.find((b) => b.type === 'code')
  expect(code?.type === 'code' ? code.text.split('\n') : []).toHaveLength(20)
})

eachStore('a source repo without a branch names HEAD in the unpushed warning', async (env) => {
  const w = await world(env, { state: { repo: true, clean: true, changes: 0, untracked: [], untrackedCount: 0, head: HEAD, pushed: false } })
  await w.act()
  expect((await w.notices())[0]).toEqual({ code: 'handoff_unpushed', params: { branch: 'HEAD' } })
})

eachStore('an incomplete flush posts the failure and leaves the source alone', async (env) => {
  const w = await world(env, { flushOffset: 5 })
  expect(await w.act()).toEqual({ ok: true })
  expect(await w.codes()).toEqual(['handoff_failed', 'step_flush', 'handoff_flushFailed', 'handoff_untouched'])
  expect(w.order).toEqual(['mac:flush'])
})

eachStore('a provider without handoff gets no offer and the action answers not_supported', async (env) => {
  const w = await world(env, { session: { provider: 'unknown-provider' } })
  expect(await w.act()).toEqual({ ok: false, code: 'not_supported', params: { provider: 'unknown-provider' } })
  expect(await w.messages()).toEqual([])
  expect(w.order).toEqual([])
})

eachStore('a target without the same folder label is refused with the mapping code and nothing is posted', async (env) => {
  const w = await world(env, { srvFavorites: [{ label: 'blog', path: '/s/blog' }] })
  expect(await w.act()).toEqual({ ok: false, code: 'handoff_noMapping' })
  expect(await w.messages()).toEqual([])
  expect(w.order).toEqual([])
})

eachStore('a source folder that is not a favorite has no mapping', async (env) => {
  const w = await world(env, { session: { cwd: '/m/other' } })
  expect(await w.act()).toEqual({ ok: false, code: 'handoff_noMapping' })
  expect(await w.messages()).toEqual([])
})

eachStore('a missing, same or offline target and a busy session are refused without posting', async (env) => {
  const w = await world(env)
  expect(await w.act(undefined, { target: 'mac' })).toEqual({ ok: false, code: 'action_stale' })
  expect(await w.act(undefined, { target: 'ghost' })).toEqual({ ok: false, code: 'no_machine' })
  w.r.directory.markBusy('t1@mac')
  expect(await w.act()).toEqual({ ok: false, code: 'session_busy' })
  w.r.directory.markIdle('t1@mac')
  w.r.agents.srv?.side.close()
  await until(() => !w.r.links.isOnline('srv'))
  expect(await w.act()).toEqual({ ok: false, code: 'offline' })
  expect(await w.messages()).toEqual([])
  expect(w.order).toEqual([])
})

eachStore('an offline source offers to open from the hub copy and flags a copy that stops in the middle of a turn', async (env) => {
  const w = await world(env, { copy: [userLine('hi'), assistantLine('ok'), userLine('left half done')] })
  await w.dropMac()
  const before = w.macCommands().length
  expect(await w.act()).toEqual({ ok: true })
  expect(await w.codes()).toEqual(['handoff_offline', 'handoff_midTurn'])
  const rows = await w.buttons()
  expect(rows.map((r) => r[0]?.label)).toEqual([{ code: 'handoff_offlineYes' }])
  expect((rows[0]?.[0]?.action as { mode?: string }).mode).toBe('offline')
  expect(w.macCommands()).toHaveLength(before)
})

eachStore('an offline source whose copy ends the turn has no mid-turn warning', async (env) => {
  const w = await world(env)
  await w.dropMac()
  await w.act()
  expect(await w.codes()).toEqual(['handoff_offline'])
})

eachStore('a session that was busy when its machine dropped is listed offline and can still be handed off', async (env) => {
  const w = await world(env, { session: { status: 'busy' } })
  await w.dropMac()
  const entry = (await w.r.control.dashboard.state()).sessions.find((s) => s.conversationId === w.conversation)
  expect([entry?.offline, entry?.capabilities.handoff]).toEqual([true, true])
  expect(await w.act()).toEqual({ ok: true })
  expect(await w.codes()).toEqual(['handoff_offline'])
  expect(await w.press('handoff_offlineYes')).toEqual({ ok: true })
  expect(w.kinds('resume')).toHaveLength(1)
})

eachStore('an offline source without a hub copy is refused and nothing is posted', async (env) => {
  const w = await world(env, { copy: null })
  await w.dropMac()
  const before = (await w.messages()).length
  expect(await w.act()).toEqual({ ok: false, code: 'handoff_noCopy' })
  expect(await w.messages()).toHaveLength(before)
})

eachStore('the offer reads the source favorites kept by the hub when the machine was never seen since the core started', async (env) => {
  const w = await world(env, { copy: [userLine('a'), assistantLine('b')] })
  await w.r.store.settings.set('favorites.ghost', JSON.stringify([{ label: 'r', path: '/g/r', repo: REMOTE }]))
  const conversation = await w.r.records.openConversation({
    kind: 'session',
    title: 'g',
    machineId: 'ghost',
    cwd: '/g/r',
    sessionId: 'sid-ghost',
    provider: 'claude',
  })
  w.r.transcripts.store.append('ghost', 'sid-ghost', 0, [userLine('x'), assistantLine('y')])
  expect(await w.r.act({ type: 'session.handoff', conversationId: conversation.id, target: 'srv' })).toEqual({ ok: true })
  expect((await w.r.store.messages.page(conversation.id, { limit: 20 })).flatMap((m) => m.blocks).map((b) => (b.type === 'notice' ? b.code : b.type))).toEqual([
    'handoff_offline',
  ])
  expect(HEAD).toHaveLength(40)
})
