import { describe, expect, test } from 'bun:test'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { newUlid, openStore, realClock } from '../../src/index'
import { conversationRepo } from '../../src/store/conversations'
import { openDb } from '../../src/store/db'
import { messageRepo } from '../../src/store/messages'
import { migrate } from '../../src/store/migrate'
import { settingsRepo } from '../../src/store/settings'
import { rejection, rig } from '../support/helpers'
import { eachStore } from '../support/stores'

const session = { kind: 'session' as const, title: 'one', machineId: 'mac', cwd: '/work', sessionId: 's-1', provider: 'claude' }

describe('conversations', () => {
  eachStore('create, read, update and list keep the same value types', async (env) => {
    const { records, store } = await rig(env)
    const a = await records.openConversation(session)
    const b = await records.openConversation({ kind: 'control', title: 'control' })
    expect(a).toMatchObject({ ...session, status: 'open', createdAt: env.clock.now(), updatedAt: env.clock.now() })
    expect(typeof a.createdAt).toBe('number')
    expect(Object.keys(b).sort()).toEqual(['createdAt', 'id', 'kind', 'status', 'title', 'updatedAt'])
    expect(await store.conversations.get(a.id)).toEqual(a)
    expect(await store.conversations.get(newUlid(1))).toBeUndefined()
    env.clock.advance(10)
    const renamed = await records.updateConversation(a.id, { title: 'two' })
    expect(renamed).toMatchObject({ title: 'two', updatedAt: env.clock.now(), createdAt: a.createdAt })
    expect((await store.conversations.list()).map((c) => c.id)).toEqual([a.id, b.id])
    expect((await store.conversations.findBySession('mac', 's-1'))?.id).toBe(a.id)
    expect(await store.conversations.findBySession('other', 's-1')).toBeUndefined()
  })

  eachStore('closing marks the conversation closed', async (env) => {
    const { records, store } = await rig(env)
    const a = await records.openConversation(session)
    const closed = await records.closeConversation(a.id)
    expect(closed?.status).toBe('closed')
    expect((await store.conversations.get(a.id))?.status).toBe('closed')
  })
})

describe('messages and actions', () => {
  eachStore('pages by id, newest first window, oldest first order', async (env) => {
    const { records, store } = await rig(env)
    const c = await records.openConversation(session)
    const ids: string[] = []
    for (const text of ['1', '2', '3', '4']) {
      env.clock.advance(1)
      ids.push((await records.createMessage({ conversationId: c.id, author: { kind: 'user' }, blocks: [{ type: 'markdown', text }] })).id)
    }
    const text = (m: { blocks: { type: string; text?: string }[] }) => m.blocks.map((b) => b.text)
    expect((await store.messages.page(c.id)).map(text)).toEqual([['1'], ['2'], ['3'], ['4']])
    expect((await store.messages.page(c.id, { beforeId: ids[3] ?? '', limit: 2 })).map(text)).toEqual([['2'], ['3']])
    expect((await store.messages.page(c.id, { limit: 1 })).map(text)).toEqual([['4']])
  })

  eachStore('create, update and delete keep booleans and optional fields typed', async (env) => {
    const { records, store } = await rig(env)
    const c = await records.openConversation(session)
    const m = await records.createMessage({
      conversationId: c.id,
      author: { kind: 'plugin', plugin: 'p' },
      blocks: [{ type: 'notice', code: 'done' }],
      notify: true,
    })
    expect(m.notify).toBe(true)
    expect(m.editedAt).toBeUndefined()
    env.clock.advance(5)
    const edited = await records.updateMessage(m.id, { blocks: [{ type: 'markdown', text: 'x' }], notify: false, editedAt: env.clock.now() })
    expect(edited).toMatchObject({ notify: false, editedAt: env.clock.now(), blocks: [{ type: 'markdown', text: 'x' }] })
    const deleted = await records.deleteMessage(m.id)
    expect(deleted?.deletedAt).toBe(env.clock.now())
    expect(await store.messages.get(m.id)).toEqual(deleted)
    expect(await records.updateMessage(newUlid(1), { notify: true })).toBeUndefined()
    expect(await records.deleteMessage(newUlid(1))).toBeUndefined()
  })

  eachStore('stored buttons are found by id and replaced when the message is updated', async (env) => {
    const { records, store } = await rig(env)
    const c = await records.openConversation(session)
    const allow = records.button({ type: 'permission.verdict', permissionId: newUlid(1), verdict: 'allow' }, { text: 'Allow' })
    const deny = records.button({ type: 'permission.verdict', permissionId: newUlid(1), verdict: 'deny' }, { text: 'Deny' })
    const m = await records.createMessage({ conversationId: c.id, author: { kind: 'session' }, blocks: [], actions: [[allow, deny]] })
    expect(await store.actions.get(allow.id)).toEqual({ ...allow, conversationId: c.id, messageId: m.id })
    expect((await store.messages.get(m.id))?.actions).toEqual([[allow, deny]])
    await records.updateMessage(m.id, { actions: [[deny]] })
    expect(await store.actions.get(allow.id)).toBeUndefined()
    expect(await store.actions.get(deny.id)).toBeDefined()
  })
})

describe('settings', () => {
  eachStore('defaults, changes and keep-open survive a reopen', async (env) => {
    const first = await env.open()
    expect(await first.settings.mode()).toBe('desk')
    expect(await first.settings.mirror()).toBe('summary')
    expect(await first.settings.syncOn()).toBe(true)
    const id = newUlid(1)
    expect(await first.settings.isKeptOpen(id)).toBe(false)
    await first.settings.setMode('away')
    await first.settings.setMirror('full')
    await first.settings.setSyncOn(false)
    await first.settings.keepOpen(id)
    await first.settings.keepOpen(id)
    await first.close()
    const second = await env.open()
    expect(await second.settings.mode()).toBe('away')
    expect(await second.settings.mirror()).toBe('full')
    expect(await second.settings.syncOn()).toBe(false)
    expect(await second.settings.isKeptOpen(id)).toBe(true)
  })
})

describe('refs', () => {
  eachStore('never leak across adapter ids and move with the external id', async (env) => {
    const { store } = await rig(env)
    const core = newUlid(1)
    const other = newUlid(2)
    const a = store.refs('a')
    const b = store.refs('b')
    await a.put('message', core, 'ext-1')
    expect(await a.external('message', core)).toBe('ext-1')
    expect(await a.core('message', 'ext-1')).toBe(core)
    expect(await b.external('message', core)).toBeUndefined()
    expect(await b.core('message', 'ext-1')).toBeUndefined()
    expect(await a.external('conversation', core)).toBeUndefined()
    await a.put('message', other, 'ext-1')
    expect(await a.core('message', 'ext-1')).toBe(other)
    expect(await a.external('message', core)).toBeUndefined()
    await a.put('message', other, 'ext-2')
    expect(await a.core('message', 'ext-1')).toBeUndefined()
    expect(await a.core('message', 'ext-2')).toBe(other)
    await a.drop('message', other)
    expect(await a.external('message', other)).toBeUndefined()
  })
})

describe('files', () => {
  eachStore('put and read round-trip and the blob is private', async (env) => {
    const { store } = await rig(env)
    const ref = await store.files.put(new Uint8Array([1, 2, 3]), 'a.bin', 'application/octet-stream')
    expect(ref).toEqual({ fileId: ref.fileId, name: 'a.bin', size: 3, mime: 'application/octet-stream' })
    expect(await store.files.read(ref.fileId)).toEqual({ name: 'a.bin', mime: 'application/octet-stream', bytes: new Uint8Array([1, 2, 3]) })
    expect(await store.files.read(newUlid(1))).toBeUndefined()
    expect(statSync(join(env.home, 'files', ref.fileId)).mode & 0o777).toBe(0o600)
  })
})

describe('persistence', () => {
  eachStore('reopening keeps conversations, messages and events', async (env) => {
    const first = await rig(env)
    const c = await first.records.openConversation(session)
    const m = await first.records.createMessage({ conversationId: c.id, author: { kind: 'user' }, blocks: [{ type: 'markdown', text: 'x' }] })
    await first.store.close()
    const second = await rig(env)
    expect(await second.store.conversations.get(c.id)).toEqual(c)
    expect(await second.store.messages.get(m.id)).toEqual(m)
    expect((await second.store.events.after(0, 10)).map((e) => e.type)).toEqual(['conversation.opened', 'message.created'])
  })

  test('the SQLite file and its sidecars are readable by the owner only', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const home = mkdtempSync(join(tmpdir(), 'sh-'))
    const store = await openStore({ url: `sqlite:${join(home, 'hub.db')}`, home, clock: realClock })
    await store.settings.setMode('away')
    for (const name of ['hub.db', 'hub.db-wal', 'hub.db-shm']) {
      expect(existsSync(join(home, name))).toBe(true)
      expect(statSync(join(home, name)).mode & 0o777).toBe(0o600)
    }
    await store.close()
    rmSync(home, { recursive: true, force: true })
  })

  test('an unknown database url is refused without echoing the url', async () => {
    const error = await rejection(openStore({ url: 'mysql://u:secret@h/db', home: '/tmp', clock: realClock }))
    expect(error.message).toContain('database url')
    expect(error.message).not.toContain('secret')
  })
})

describe('held queue and read marks', () => {
  eachStore('held entries keep their order, text and state, and clear together', async (env) => {
    const { records, store } = await rig(env)
    const a = await records.openConversation(session)
    const b = await records.openConversation({ kind: 'control', title: 'control' })
    const made = new Map<number, string>()
    const id = (n: number): string => {
      const known = made.get(n) ?? newUlid(env.clock.now() + n)
      made.set(n, known)
      return known
    }
    await store.held.add({ id: id(1), conversationId: a.id, text: 'one', messageId: id(100) })
    await store.held.add({ id: id(2), conversationId: a.id, text: 'two' })
    await store.held.add({ id: id(3), conversationId: b.id, text: 'other' })
    expect((await store.held.entries(a.id)).map((e) => [e.text, e.messageId])).toEqual([
      ['one', id(100)],
      ['two', undefined],
    ])
    await store.held.setText(id(2), 'two fixed')
    await store.held.setState({ conversationId: a.id, stalled: false })
    await store.held.setState({ conversationId: a.id, stalled: true, messageId: id(7) })
    expect(await store.held.state(a.id)).toEqual({ conversationId: a.id, stalled: true, messageId: id(7) })
    expect((await store.held.conversations()).sort()).toEqual([a.id, b.id].sort())
    await store.held.remove(id(1))
    expect((await store.held.entries(a.id)).map((e) => e.text)).toEqual(['two fixed'])
    await store.held.clear(a.id)
    expect(await store.held.entries(a.id)).toEqual([])
    expect(await store.held.state(a.id)).toBeUndefined()
    expect(await store.held.conversations()).toEqual([b.id])
  })

  eachStore('the read mark of a conversation only moves forward', async (env) => {
    const { records, store } = await rig(env)
    const a = await records.openConversation(session)
    expect(await store.settings.readUpTo(a.id)).toBeUndefined()
    const [early, middle, late] = [newUlid(1000), newUlid(2000), newUlid(3000)]
    await store.settings.setReadUpTo(a.id, middle)
    await store.settings.setReadUpTo(a.id, early)
    expect(await store.settings.readUpTo(a.id)).toBe(middle)
    await store.settings.setReadUpTo(a.id, late)
    expect(await store.settings.readUpTo(a.id)).toBe(late)
  })
})

describe('origin', () => {
  eachStore('a message origin survives the store and a message without one stays without', async (env) => {
    const { records, store } = await rig(env)
    const c = await records.openConversation(session)
    const text = [{ type: 'markdown' as const, text: 'hi' }]
    const from = await records.createMessage({ conversationId: c.id, author: { kind: 'user' }, blocks: text, origin: 'telegram' })
    const plain = await records.createMessage({ conversationId: c.id, author: { kind: 'user' }, blocks: text })
    expect(await store.messages.get(from.id)).toEqual(from)
    expect((await store.messages.get(from.id))?.origin).toBe('telegram')
    expect('origin' in ((await store.messages.get(plain.id)) ?? {})).toBe(false)
    expect((await store.messages.page(c.id)).map((m) => m.origin)).toEqual(['telegram', undefined])
    const edited = await store.messages.update(from.id, { notify: true })
    expect(edited?.origin).toBe('telegram')
  })
})

describe('delivery', () => {
  eachStore('a delivery state survives the store, a patch moves it on and a message without one stays without', async (env) => {
    const { records, store } = await rig(env)
    const c = await records.openConversation(session)
    const text = [{ type: 'markdown' as const, text: 'hi' }]
    const sent = await records.createMessage({ conversationId: c.id, author: { kind: 'user' }, blocks: text, delivery: 'stored' })
    const plain = await records.createMessage({ conversationId: c.id, author: { kind: 'user' }, blocks: text })
    expect((await store.messages.get(sent.id))?.delivery).toBe('stored')
    expect('delivery' in ((await store.messages.get(plain.id)) ?? {})).toBe(false)
    const delivered = await records.updateMessage(sent.id, { delivery: 'delivered' })
    expect(delivered?.delivery).toBe('delivered')
    expect((await store.messages.page(c.id)).map((m) => m.delivery)).toEqual(['delivered', undefined])
    expect((await records.updateMessage(sent.id, { notify: true }))?.delivery).toBe('delivered')
  })

  eachStore('a read state survives reopening and is never moved back by a late delivery patch', async (env) => {
    const first = await rig(env)
    const c = await first.records.openConversation(session)
    const text = [{ type: 'markdown' as const, text: 'hi' }]
    const a = await first.records.createMessage({ conversationId: c.id, author: { kind: 'user' }, blocks: text, delivery: 'delivered' })
    await first.records.createMessage({ conversationId: c.id, author: { kind: 'user' }, blocks: text, delivery: 'delivered' })
    await first.records.createMessage({ conversationId: c.id, author: { kind: 'user' }, blocks: text, delivery: 'stored' })
    expect((await first.records.updateMessage(a.id, { delivery: 'read' }))?.delivery).toBe('read')
    expect((await first.records.updateMessage(a.id, { delivery: 'delivered' }))?.delivery).toBe('read')
    expect((await first.records.updateMessage(a.id, { delivery: 'stored' }))?.delivery).toBe('read')
    await first.store.close()
    const second = await rig(env)
    expect((await second.store.messages.page(c.id)).map((m) => m.delivery)).toEqual(['read', 'delivered', 'stored'])
  })

  eachStore(
    'marking answered takes every delivered owner message of the conversation, also older than a session message, and skips deleted ones',
    async (env) => {
      const { records, store } = await rig(env)
      const c = await records.openConversation(session)
      const other = await records.openConversation({ ...session, sessionId: 's-2' })
      const text = [{ type: 'markdown' as const, text: 'hi' }]
      const make = async (conversationId: string, kind: 'user' | 'session', delivery?: 'stored' | 'delivered') => {
        env.clock.advance(1)
        return records.createMessage({ conversationId, author: { kind }, blocks: text, ...(delivery === undefined ? {} : { delivery }) })
      }
      const old = await make(c.id, 'user', 'delivered')
      await make(c.id, 'session')
      const fresh = await make(c.id, 'user', 'delivered')
      const gone = await make(c.id, 'user', 'delivered')
      await make(c.id, 'user', 'stored')
      await make(c.id, 'user')
      const elsewhere = await make(other.id, 'user', 'delivered')
      await records.deleteMessage(gone.id)
      const marked = await store.messages.markAnswered(c.id)
      expect(marked.map((m) => [m.id, m.delivery])).toEqual([
        [old.id, 'read'],
        [fresh.id, 'read'],
      ])
      expect((await store.messages.get(old.id))?.delivery).toBe('read')
      expect((await store.messages.get(gone.id))?.delivery).toBe('delivered')
      expect((await store.messages.get(elsewhere.id))?.delivery).toBe('delivered')
      expect(await store.messages.markAnswered(c.id)).toEqual([])
    },
  )

  eachStore('a delivery value the hub does not know loads as delivered in pages and in replayed events', async (env) => {
    const { records, store } = await rig(env)
    const db = await openDb(env.url, env.home)
    try {
      const c = await records.openConversation(session)
      const m = await records.createMessage({
        conversationId: c.id,
        author: { kind: 'user' },
        blocks: [{ type: 'markdown', text: 'hi' }],
        delivery: 'delivered',
      })
      await db.sql`update messages set delivery = 'seen' where id = ${m.id}`
      await db.sql`update events set data = replace(data, '"delivery":"delivered"', '"delivery":"seen"') where type = 'message.created'`
      expect((await store.messages.get(m.id))?.delivery).toBe('delivered')
      const created = (await store.events.after(0, 100)).find((e) => e.type === 'message.created')
      expect(created?.type === 'message.created' ? created.message.delivery : undefined).toBe('delivered')
    } finally {
      await db.sql.close()
    }
  })
})

describe('transactions', () => {
  eachStore('a rolled back transaction takes only its own rows while other writes interleave on the same connection', async (env) => {
    const db = await openDb(env.url, env.home)
    try {
      await migrate(db)
      const messages = messageRepo(db)
      const settings = settingsRepo(db)
      const conversations = conversationRepo(db)
      const now = env.clock.now()
      const c = { id: newUlid(now), kind: 'control' as const, title: 'c', status: 'open' as const, createdAt: now, updatedAt: now }
      await conversations.create(c)
      const ids = Array.from({ length: 50 }, (_, i) => newUlid(now + i + 1))
      const created = ids.map((id, i) =>
        messages.create({
          id,
          conversationId: c.id,
          author: { kind: 'user' },
          blocks: [{ type: 'markdown', text: String(i) }],
          actions: [],
          notify: false,
          createdAt: now + i,
        }),
      )
      const reads = ids.map((id) => settings.setReadUpTo(id, id))
      const failing = db.sql
        .begin(async (tx) => {
          await tx`insert into settings (key, value) values ('doomed', '1')`
          await Bun.sleep(5)
          throw new Error('boom')
        })
        .then(
          () => 'committed',
          () => 'rolled back',
        )
      const [, , outcome] = await Promise.all([Promise.all(created), Promise.all(reads), failing])
      expect(outcome).toBe('rolled back')
      expect(await settings.get('doomed')).toBeUndefined()
      expect(await messages.page(c.id, { limit: 100 })).toHaveLength(50)
      for (const id of ids) expect(await settings.get(`read.${id}`)).toBe(id)
    } finally {
      await db.sql.close()
    }
  })

  eachStore('concurrent partial updates of one conversation or message both land', async (env) => {
    const { records, store } = await rig(env)
    const c = await records.openConversation(session)
    await Promise.all([store.conversations.update(c.id, { title: 'renamed' }), store.conversations.update(c.id, { status: 'closed' })])
    expect(await store.conversations.get(c.id)).toMatchObject({ title: 'renamed', status: 'closed' })
    const m = await records.createMessage({ conversationId: c.id, author: { kind: 'user' }, blocks: [{ type: 'markdown', text: 'a' }] })
    await Promise.all([store.messages.update(m.id, { blocks: [{ type: 'markdown', text: 'b' }] }), store.messages.update(m.id, { notify: true })])
    expect(await store.messages.get(m.id)).toMatchObject({ blocks: [{ type: 'markdown', text: 'b' }], notify: true })
  })
})
