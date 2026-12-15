import { describe, expect, test } from 'bun:test'
import { createProviderLookup } from '../../src/index'
import { sessionRig, snap, SID_A, SID_B, SID_C } from '../support/sessions'
import { eachStore } from '../support/stores'

describe('conversation mapping', () => {
  eachStore('a connected session gets a conversation with its provider, an ended unknown one does not', async (env) => {
    const { directory, store } = await sessionRig(env)
    const live = await directory.upsert('mac', snap('t1', { sessionId: SID_A, name: 'feat' }))
    expect(live.conversationId).toBeDefined()
    const listed = await store.conversations.list()
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({
      id: live.conversationId,
      kind: 'session',
      machineId: 'mac',
      sessionId: SID_A,
      provider: 'claude',
      status: 'open',
      title: 'feat',
      titleSource: 'name',
    })
    const ended = await directory.upsert('mac', snap('t2', { sessionId: SID_B, connected: false, status: 'ended' }))
    expect(ended.conversationId).toBeUndefined()
    expect(await store.conversations.list()).toHaveLength(1)
  })

  eachStore('concurrent events for one session never open two conversations', async (env) => {
    const { directory, store } = await sessionRig(env)
    const [a, b] = await Promise.all([
      directory.upsert('mac', snap('t1')),
      directory.upsert('mac', snap('t1', { sessionId: SID_A })),
      directory.upsert('mac', snap('t1', { sessionId: SID_A, status: 'busy' })),
    ])
    expect(a.conversationId).toBeDefined()
    expect(b.conversationId).toBe(a.conversationId)
    expect(await store.conversations.list()).toHaveLength(1)
  })

  eachStore('the conversation of a session survives a restart through its session id', async (env) => {
    const first = await sessionRig(env)
    const a = await first.directory.upsert('mac', snap('t1', { sessionId: SID_A }))
    const again = await first.reopen()
    const b = await again.upsert('mac', snap('t9', { sessionId: SID_A }))
    expect(b.conversationId).toBe(a.conversationId)
    expect(await first.store.conversations.list()).toHaveLength(1)
  })

  eachStore('a known tag restores its conversation before the session id is known', async (env) => {
    const first = await sessionRig(env)
    const a = await first.directory.upsert('mac', snap('t1', { sessionId: SID_A }))
    const again = await first.reopen()
    const b = await again.upsert('mac', snap('t1'))
    expect(b.conversationId).toBe(a.conversationId)
    const stranger = await again.upsert('mac', snap('zz'))
    expect(stranger.conversationId).not.toBe(a.conversationId)
  })

  eachStore('a new session id on the same tag keeps the conversation and rekeys it', async (env) => {
    const { directory, store } = await sessionRig(env)
    const a = await directory.upsert('mac', snap('t1', { sessionId: SID_A }))
    const b = await directory.upsert('mac', snap('t1', { sessionId: SID_B }))
    expect(b.conversationId).toBe(a.conversationId)
    expect((await store.conversations.get(a.conversationId ?? ''))?.sessionId).toBe(SID_B)
    expect(directory.bySessionId(SID_A)).toBeUndefined()
    expect(directory.bySessionId(SID_B)?.key).toBe('t1@mac')
  })

  eachStore('a stored session id wins over the conversation a tag opened earlier', async (env) => {
    const { directory } = await sessionRig(env)
    const stored = await directory.upsert('mac', snap('t1', { sessionId: SID_A }))
    const early = await directory.upsert('mac', snap('t2'))
    expect(early.conversationId).not.toBe(stored.conversationId)
    const resumed = await directory.upsert('mac', snap('t2', { sessionId: SID_A }))
    expect(resumed.conversationId).toBe(stored.conversationId)
  })

  eachStore('the same tag and the same session id on two machines never cross', async (env) => {
    const { directory, store } = await sessionRig(env, [
      { id: 'mac', name: 'MacBook' },
      { id: 'srv', name: 'Server' },
    ])
    const a = await directory.upsert('mac', snap('t1', { sessionId: SID_A }))
    const b = await directory.upsert('srv', snap('t1', { sessionId: SID_B }))
    expect(a.conversationId).not.toBe(b.conversationId)
    expect(directory.byConversation(a.conversationId ?? '')?.machineId).toBe('mac')
    expect(directory.byConversation(b.conversationId ?? '')?.machineId).toBe('srv')
    const again = await directory.upsert('srv', snap('t1', { sessionId: SID_B, cwd: '/srv/demo' }))
    expect(again.conversationId).toBe(b.conversationId)
    expect((await store.conversations.get(a.conversationId ?? ''))?.cwd).toBe('/w/demo')
    const tagOnly = await directory.upsert('srv', snap('t7'))
    const tagOnlyMac = await directory.upsert('mac', snap('t7'))
    expect(tagOnly.conversationId).not.toBe(tagOnlyMac.conversationId)
    expect(directory.get('t1@mac')?.conversationId).toBe(a.conversationId)
    expect(directory.get('t1@srv')?.conversationId).toBe(b.conversationId)
  })

  eachStore('the conversation keeps the provider it was opened with across a resume', async (env) => {
    const { directory, store } = await sessionRig(env)
    const a = await directory.upsert('mac', snap('t1', { sessionId: SID_A }))
    await directory.upsert('mac', snap('t1', { sessionId: SID_A, provider: 'unknown-provider', connected: false, status: 'ended' }))
    const resumed = await directory.upsert('mac', snap('t2', { sessionId: SID_A, provider: 'unknown-provider' }))
    expect(resumed.conversationId).toBe(a.conversationId)
    expect((await store.conversations.get(a.conversationId ?? ''))?.provider).toBe('claude')
  })

  eachStore('a closed conversation reopens when its session is live again and stays closed while it is not', async (env) => {
    const { directory, store, records } = await sessionRig(env)
    const a = await directory.upsert('mac', snap('t1', { sessionId: SID_A }))
    await records.closeConversation(a.conversationId ?? '')
    await directory.upsert('mac', snap('t1', { sessionId: SID_A, connected: false, status: 'ended' }))
    expect((await store.conversations.get(a.conversationId ?? ''))?.status).toBe('closed')
    await directory.upsert('mac', snap('t1', { sessionId: SID_A }))
    expect((await store.conversations.get(a.conversationId ?? ''))?.status).toBe('open')
  })

  eachStore('a title never carries the machine, a peer or the folder of a named session', async (env) => {
    const many = await sessionRig(env, [
      { id: 'mac', name: 'MacBook' },
      { id: 'srv', name: 'Server' },
    ])
    const a = await many.directory.upsert('mac', snap('t1', { sessionId: SID_A, name: 'feat' }))
    const b = await many.directory.upsert('srv', snap('t1', { sessionId: SID_B, name: 'feat' }))
    const c = await many.directory.upsert('mac', snap('t2', { sessionId: SID_C, name: 'feat' }))
    for (const s of [a, b, c]) expect(many.directory.lead(s)).toEqual({ title: 'feat', source: 'name' })
    const titles = (await many.store.conversations.list()).map((x) => x.title)
    expect(titles).toEqual(['feat', 'feat', 'feat'])
  })

  eachStore('a provisional folder title is replaced by the first real lead and frozen after that', async (env) => {
    const { directory, store } = await sessionRig(env)
    const titleOf = async (id: string | undefined) => (await store.conversations.get(id ?? ''))?.title
    const a = await directory.upsert('mac', snap('t1', { sessionId: SID_A, branch: 'main' }))
    expect(await titleOf(a.conversationId)).toBe('demo · main')
    expect((await store.conversations.get(a.conversationId ?? ''))?.titleSource).toBe('folder')
    await directory.upsert('mac', snap('t1', { sessionId: SID_A, branch: 'dev' }))
    expect(await titleOf(a.conversationId)).toBe('demo · dev')
    await directory.upsert('mac', snap('t1', { sessionId: SID_A, conversationTitle: 'weekly report' }))
    expect(await titleOf(a.conversationId)).toBe('weekly report')
    await directory.upsert('mac', snap('t1', { sessionId: SID_A, conversationTitle: 'weekly report', transcriptTitle: 'AI title' }))
    await directory.upsert('mac', snap('t1', { sessionId: SID_A, name: 'renamed' }))
    expect(await titleOf(a.conversationId)).toBe('weekly report')
    expect((await store.conversations.get(a.conversationId ?? ''))?.titleSource).toBe('prompt')
    const types = (await store.events.after(0, 100)).map((e) => e.type)
    expect(types).toEqual(['conversation.opened', 'conversation.updated', 'conversation.updated'])
  })

  eachStore('a title set by the first prompt is not replaced by the AI title of the transcript', async (env) => {
    const { directory, store } = await sessionRig(env)
    const a = await directory.upsert('mac', snap('t1', { sessionId: SID_A, conversationTitle: 'first prompt' }))
    await directory.upsert('mac', snap('t1', { sessionId: SID_A, conversationTitle: 'first prompt', transcriptTitle: 'AI title' }))
    expect((await store.conversations.get(a.conversationId ?? ''))?.title).toBe('first prompt')
  })

  eachStore('a provisional title is not taken from a pane that belonged to another conversation', async (env) => {
    const { directory, store } = await sessionRig(env)
    await directory.upsert('mac', snap('t1', { sessionId: SID_A, conversationTitle: 'alpha' }))
    const bId = (await directory.upsert('mac', snap('t2', { sessionId: SID_B }))).conversationId
    await directory.upsert('mac', snap('t1', { sessionId: SID_B, conversationTitle: 'alpha' }))
    expect((await store.conversations.get(bId ?? ''))?.title).toBe('demo · ')
  })

  eachStore('a resumed conversation keeps its own title when the pane had another', async (env) => {
    const { directory, store } = await sessionRig(env)
    const aId = (await directory.upsert('mac', snap('t1', { sessionId: SID_A, conversationTitle: 'alpha' }))).conversationId
    const bId = (await directory.upsert('mac', snap('t2', { sessionId: SID_B, conversationTitle: 'beta' }))).conversationId
    await directory.upsert('mac', snap('t1', { sessionId: SID_B, name: 'alpha', conversationTitle: 'alpha', transcriptTitle: 'alpha' }))
    const titles = async (id: string | undefined) => (await store.conversations.get(id ?? ''))?.title
    expect(await titles(bId)).toBe('beta')
    expect(await titles(aId)).toBe('alpha')
  })
})

describe('stale copies and ownership', () => {
  eachStore('a handed-off copy on another machine stays stale, connected or not, until an explicit resume there', async (env) => {
    const { directory } = await sessionRig(env, [
      { id: 'mac', name: 'MacBook' },
      { id: 'srv', name: 'Server' },
    ])
    const mac = await directory.upsert('mac', snap('t1', { sessionId: SID_A, cwd: '/mac/demo' }))
    directory.markGone('mac')
    const srv = await directory.upsert('srv', snap('t9', { sessionId: SID_A, cwd: '/srv/demo', lastSeen: 2 }))
    expect(srv.conversationId).toBe(mac.conversationId)
    await directory.markHandedOff(SID_A, 'srv', '/srv/demo', 'main')
    directory.markGone('srv')
    const back = await directory.upsert('mac', snap('t1', { sessionId: SID_A, cwd: '/mac/demo', lastSeen: 3 }))
    expect(directory.isStale(back)).toBe(true)
    expect(back.conversationId).toBeUndefined()
    expect(directory.list().map((s) => s.key)).toEqual(['t9@srv'])
    expect(directory.bySessionId(SID_A)?.key).toBe('t9@srv')
    expect((await directory.find(SID_A.slice(0, 8)))?.key).toBe('t9@srv')
    expect(directory.ownerOf(SID_A)).toBe('srv')
    expect(await directory.resumeOn(SID_A, 'srv', '/srv/demo')).toBe(false)
    expect(directory.isStale(back)).toBe(true)
    expect(await directory.resumeOn(SID_A, 'mac', '/mac/demo')).toBe(true)
    expect(directory.isStale(back)).toBe(false)
    expect(back.conversationId).toBe(mac.conversationId)
    expect(directory.bySessionId(SID_A)?.key).toBe('t1@mac')
    expect(directory.ownerOf(SID_A)).toBe('mac')
  })

  eachStore('a live copy on the owner makes the other machine stale without any handoff', async (env) => {
    const { directory } = await sessionRig(env, [
      { id: 'mac', name: 'MacBook' },
      { id: 'srv', name: 'Server' },
    ])
    const mac = await directory.upsert('mac', snap('t1', { sessionId: SID_A }))
    const srv = await directory.upsert('srv', snap('t5', { sessionId: SID_A }))
    expect(directory.isStale(srv)).toBe(true)
    expect(srv.conversationId).toBeUndefined()
    expect(directory.isStale(mac)).toBe(false)
    directory.markGone('mac')
    const later = await directory.upsert('srv', snap('t5', { sessionId: SID_A }))
    expect(directory.isStale(later)).toBe(false)
    expect(directory.ownerOf(SID_A)).toBe('srv')
    expect(later.conversationId).toBe(mac.conversationId)
  })

  eachStore('resumeOn moves ownership only when the old owner has no live copy', async (env) => {
    const { directory } = await sessionRig(env, [
      { id: 'mac', name: 'MacBook' },
      { id: 'srv', name: 'Server' },
    ])
    await directory.upsert('mac', snap('t1', { sessionId: SID_A }))
    await directory.markHandedOff(SID_A, 'mac', '/w/demo')
    expect(await directory.resumeOn(SID_A, 'srv', '/srv/demo')).toBe(false)
    expect(directory.ownerOf(SID_A)).toBe('mac')
    directory.markGone('mac')
    expect(await directory.resumeOn(SID_A, 'srv', '/srv/demo')).toBe(true)
    expect(directory.ownerOf(SID_A)).toBe('srv')
    expect(await directory.resumeOn(SID_B, 'srv', '/srv/demo')).toBe(false)
  })

  eachStore('bySessionId prefers a connected copy over an ended one and the owner over the rest', async (env) => {
    const { directory } = await sessionRig(env, [
      { id: 'mac', name: 'MacBook' },
      { id: 'srv', name: 'Server' },
    ])
    await directory.upsert('srv', snap('b', { sessionId: SID_A }))
    directory.markGone('srv')
    expect(directory.bySessionId(SID_A)?.key).toBe('b@srv')
    await directory.upsert('mac', snap('a', { sessionId: SID_A }))
    expect(directory.ownerOf(SID_A)).toBe('mac')
    expect(directory.bySessionId(SID_A)?.key).toBe('a@mac')
    directory.markGone('mac')
    expect(directory.bySessionId(SID_A)?.key).toBe('a@mac')
    expect(directory.bySessionId(SID_B)).toBeUndefined()
  })

  eachStore('find still answers from the stored sessions after a restart, with cwd and branch', async (env) => {
    const first = await sessionRig(env)
    const a = await first.directory.upsert('mac', snap('t1', { sessionId: SID_A, cwd: '/mac/demo', branch: 'feat' }))
    const again = await first.reopen()
    expect(again.list()).toEqual([])
    expect(await again.find(SID_A.slice(0, 8))).toMatchObject({
      sessionId: SID_A,
      machineId: 'mac',
      cwd: '/mac/demo',
      branch: 'feat',
      connected: false,
      status: 'ended',
      conversationId: a.conversationId,
    })
    expect(await again.find('ffff')).toBeUndefined()
  })
})

describe('upsert', () => {
  eachStore('a snapshot after a subagent event moves lastSeen without changing status, and activeAt is never stamped', async (env) => {
    const { directory } = await sessionRig(env)
    const base = snap('t1', { sessionId: SID_A, lastSeen: 5 })
    expect((await directory.upsert('mac', base)).activeAt).toBeUndefined()
    await directory.upsert('mac', { ...base, lastSeen: 99 })
    expect(directory.get('t1@mac')).toMatchObject({ lastSeen: 99, status: 'idle' })
    expect((await directory.upsert('mac', { ...base, activeAt: 42 })).activeAt).toBe(42)
    expect(directory.get('t1@mac')?.activeAt).toBe(42)
  })

  eachStore('a snapshot replaces what it leaves out and keeps the hub-owned fields', async (env) => {
    const { directory } = await sessionRig(env)
    const a = await directory.upsert('mac', snap('t1', { sessionId: SID_A, pane: '%1' }))
    const id = a.conversationId
    const b = await directory.upsert('mac', snap('t1', { sessionId: SID_A }))
    expect(b).toBe(a)
    expect(b.pane).toBeUndefined()
    expect(b.conversationId).toBe(id)
  })

  eachStore('the session account is recorded and survives a snapshot without one', async (env) => {
    const { directory } = await sessionRig(env)
    await directory.upsert('mac', snap('t1', { sessionId: SID_A, account: 'work' }))
    await directory.upsert('mac', snap('t1', { sessionId: SID_A }))
    expect(directory.accountOf(SID_A)).toBe('work')
  })

  eachStore('an account recorded while a snapshot is being stored is not lost and does not drop the snapshot', async (env) => {
    const first = await sessionRig(env)
    await first.directory.upsert('mac', snap('t1', { sessionId: SID_A, branch: 'old' }))
    await Promise.all([first.directory.upsert('mac', snap('t1', { sessionId: SID_A, branch: 'new' })), first.directory.setAccount(SID_A, 'work')])
    const again = await first.reopen()
    expect(again.accountOf(SID_A)).toBe('work')
    expect((await again.find(SID_A.slice(0, 8)))?.branch).toBe('new')
  })

  eachStore('reconcile ends the sessions a hello leaves out and markGone ends the rest', async (env) => {
    const { directory } = await sessionRig(env)
    await directory.reconcile('mac', [snap('a', { sessionId: SID_A }), snap('b', { sessionId: SID_B })])
    const left = await directory.reconcile('mac', [snap('a', { sessionId: SID_A })])
    expect(left.map((s) => [s.tag, s.connected, s.status])).toEqual([
      ['a', true, 'idle'],
      ['b', false, 'ended'],
    ])
    expect(directory.markGone('mac').map((s) => s.tag)).toEqual(['a'])
    expect(directory.markGone('mac')).toEqual([])
  })

  eachStore('markBusy and markIdle only move a busy session back to idle', async (env) => {
    const { directory, clock } = await sessionRigClock(env)
    await directory.upsert('mac', snap('t1'))
    directory.markIdle('t1@mac')
    expect(directory.get('t1@mac')?.status).toBe('idle')
    directory.markBusy('t1@mac')
    expect(directory.get('t1@mac')?.status).toBe('busy')
    expect(directory.get('t1@mac')?.lastSeen).toBe(clock)
    directory.markIdle('t1@mac')
    expect(directory.get('t1@mac')?.status).toBe('idle')
  })
})

async function sessionRigClock(env: Parameters<typeof sessionRig>[0]) {
  const r = await sessionRig(env)
  return { directory: r.directory, clock: env.clock.now() }
}

describe('repo activity', () => {
  const R = 'git@github.com:o/r.git'

  eachStore('remote and activity persist per machine session and survive a new directory', async (env) => {
    const first = await sessionRig(env)
    await first.directory.upsert('mac', snap('t', { sessionId: SID_A, remote: R, activeAt: 500 }))
    expect(await first.store.machineSessions.list()).toEqual([{ sessionId: SID_A, machineId: 'mac', cwd: '/w/demo', handedOff: false, remote: R, at: 500 }])
    const again = await first.reopen()
    expect(again.repoActivity('https://github.com/o/r')).toEqual([{ machineId: 'mac', cwd: '/w/demo', at: 500 }])
  })

  eachStore('a snapshot without activeAt keeps the stored activity of that session', async (env) => {
    const first = await sessionRig(env)
    await first.directory.upsert('mac', snap('t', { sessionId: SID_A, activeAt: 500 }))
    const again = await first.reopen()
    expect((await again.upsert('mac', snap('t', { sessionId: SID_A }))).activeAt).toBe(500)
  })

  eachStore('at never moves backwards', async (env) => {
    const { directory } = await sessionRig(env)
    await directory.upsert('mac', snap('t', { sessionId: SID_A, remote: R, activeAt: 900_000 }))
    await directory.upsert('mac', snap('t', { sessionId: SID_A, remote: R, activeAt: 100, cwd: '/w/moved' }))
    expect(directory.repoActivity(R)).toEqual([{ machineId: 'mac', cwd: '/w/moved', at: 900_000 }])
  })

  eachStore('activity ticks inside the write window are not written', async (env) => {
    const { directory, store } = await sessionRig(env)
    await directory.upsert('mac', snap('t', { sessionId: SID_A, remote: R, activeAt: 1_000_000 }))
    await directory.upsert('mac', snap('t', { sessionId: SID_A, remote: R, activeAt: 1_005_000 }))
    expect((await store.machineSessions.list())[0]?.at).toBe(1_000_000)
    await directory.upsert('mac', snap('t', { sessionId: SID_A, remote: R, activeAt: 1_070_000 }))
    expect((await store.machineSessions.list())[0]?.at).toBe(1_070_000)
  })

  eachStore('repoActivity groups url spellings, keeps the newest entry per machine, newest machine first', async (env) => {
    const { directory } = await sessionRig(env)
    await directory.upsert('mac', snap('a', { sessionId: SID_A, cwd: '/mac/old', remote: R, activeAt: 100 }))
    await directory.upsert('mac', snap('b', { sessionId: SID_B, cwd: '/mac/new', remote: R, activeAt: 300 }))
    await directory.upsert('srv', snap('c', { sessionId: SID_C, cwd: '/srv/r', remote: 'https://github.com/o/r', activeAt: 200 }))
    await directory.upsert(
      'srv',
      snap('d', { sessionId: '3f8fad5b-d9cb-469f-a165-70867728950e', cwd: '/srv/other', remote: 'git@github.com:o/other.git', activeAt: 900 }),
    )
    expect(directory.repoActivity('https://github.com/o/r.git')).toEqual([
      { machineId: 'mac', cwd: '/mac/new', at: 300 },
      { machineId: 'srv', cwd: '/srv/r', at: 200 },
    ])
    expect(directory.remoteAt('mac', '/mac/new')).toBe(R)
    expect(directory.remoteAt('mac', '/nowhere')).toBeUndefined()
  })
})

describe('capabilities', () => {
  eachStore('a claude session has every flag but login and a session of an unknown provider has none', async (env) => {
    const { directory } = await sessionRig(env)
    await directory.upsert('mac', snap('c', { sessionId: SID_A }))
    await directory.upsert('mac', snap('g', { sessionId: SID_B, provider: 'unknown-provider' }))
    expect(Object.entries(directory.capabilities('c@mac')).filter(([, on]) => !on)).toEqual([['login', false]])
    expect(Object.values(directory.capabilities('g@mac')).some(Boolean)).toBe(false)
    expect(Object.values(directory.capabilities('missing@mac')).some(Boolean)).toBe(false)
  })

  test('capabilitiesOf returns a copy', () => {
    const lookup = createProviderLookup(() => [])
    const a = lookup.capabilitiesOf('mac', 'claude')
    a.terminal = false
    expect(lookup.capabilitiesOf('mac', 'claude').terminal).toBe(true)
  })
})
