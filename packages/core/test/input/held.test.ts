import { expect } from 'bun:test'
import { until } from '../support/helpers'
import { SID_A, SID_B } from '../support/sessions'
import { eachStore } from '../support/stores'
import { snap } from '../flow/support'
import { inputRig } from './support'
import type { InputRig } from './support'
import type { StoreEnv } from '../support/stores'

const busy = async (env: StoreEnv, queue = {}): Promise<InputRig> => {
  const r = await inputRig(env, { queue })
  await r.start('mac', [snap('t1', { sessionId: SID_A, status: 'busy' })])
  return r
}

const heldMessage = async (r: InputRig) => (await r.all('t1@mac')).find((m) => m.blocks[0]?.type === 'held' || m.blocks[0]?.type === 'notice')

const heldBlock = async (r: InputRig) => {
  const block = (await heldMessage(r))?.blocks[0]
  if (block?.type !== 'held') throw new Error('queue message is not a held block')
  return block
}

const texts = async (r: InputRig) => (await heldBlock(r)).entries.map((e) => e.text)

const stop = async (r: InputRig) => {
  await r.hook('mac', 't1', 'Stop', {}, snap('t1', { sessionId: SID_A, status: 'idle' }))
  await r.flow.settled()
}

eachStore('several messages become one queue message edited in place', async (env) => {
  const r = await busy(env)
  await r.send('t1@mac', 'first')
  await r.send('t1@mac', 'second')
  const queues = (await r.all('t1@mac')).filter((m) => m.blocks[0]?.type === 'held')
  expect(queues).toHaveLength(1)
  expect(await texts(r)).toEqual(['first', 'second'])
  expect(r.commands('mac', 'inbound')).toEqual([])
  const buttons = queues[0]?.actions
  const rows = (await heldMessage(r))?.actions
  expect(rows?.[0]?.map((b) => b.label)).toEqual([
    { code: 'button_held_delete', params: { n: 1 } },
    { code: 'button_held_delete', params: { n: 2 } },
  ])
  expect(rows?.[1]?.map((b) => b.action.type)).toEqual(['held.sendNow'])
  expect(buttons).toBeDefined()
})

eachStore('two messages sent at once still make a single queue message', async (env) => {
  const r = await busy(env)
  await Promise.all([r.send('t1@mac', 'a'), r.send('t1@mac', 'b')])
  const all = await r.all('t1@mac')
  expect(all.filter((m) => m.blocks[0]?.type === 'held')).toHaveLength(1)
  const chat = all.flatMap((m) => (m.author.kind === 'user' && m.blocks[0]?.type === 'markdown' ? [m.blocks[0].text] : []))
  expect(chat.toSorted()).toEqual(['a', 'b'])
  expect(await texts(r)).toEqual(chat)
})

eachStore('long entries are clipped to the configured preview but delivered whole', async (env) => {
  const r = await busy(env, { previewChars: 6 })
  await r.send('t1@mac', 'abcdefghij')
  expect(await texts(r)).toEqual(['abcde…'])
  await stop(r)
  expect(r.commands('mac', 'inbound')[0]?.args.text).toBe('abcdefghij')
})

eachStore('the queue is capped by the configured maximum and says so with the limit', async (env) => {
  const r = await busy(env, { maxEntries: 1 })
  await r.send('t1@mac', 'one')
  expect(await r.send('t1@mac', 'two')).toEqual({ ok: false, code: 'held_full', params: { max: 1 } })
  expect(await texts(r)).toEqual(['one'])
})

eachStore('stop flushes the queue as one joined inbound and marks the queue message sent', async (env) => {
  const r = await busy(env)
  await r.send('t1@mac', 'first')
  await r.send('t1@mac', 'second')
  await stop(r)
  expect(r.commands('mac', 'inbound')).toEqual([{ name: 'inbound', args: { tag: 't1', text: 'first\n\nsecond' } }])
  expect(r.session('t1@mac').status).toBe('busy')
  const queue = (await r.all('t1@mac')).find((m) => m.blocks[0]?.type === 'notice' && m.author.kind === 'system' && m.blocks[0].code === 'held_sent')
  expect(queue?.blocks).toEqual([{ type: 'notice', code: 'held_sent', params: { count: 2 } }])
  expect(queue?.actions).toEqual([])
  await stop(r)
  expect(r.commands('mac', 'inbound')).toHaveLength(1)
})

eachStore('stop with an empty queue sends nothing', async (env) => {
  const r = await busy(env)
  await stop(r)
  expect(r.commands('mac', 'inbound')).toEqual([])
})

eachStore('the held delivery runs inside the serial queue of the done message, after it', async (env) => {
  const r = await inputRig(env)
  let doneSeen: boolean | undefined
  await r.start('mac', [snap('t1', { sessionId: SID_A, status: 'busy' })], {
    inbound: async () => {
      doneSeen = (await r.all('t1@mac')).some((m) => m.blocks.some((b) => b.type === 'notice' && b.code === 'done'))
    },
  })
  await r.send('t1@mac', 'first')
  await stop(r)
  expect(r.commands('mac', 'inbound')).toHaveLength(1)
  expect(doneSeen).toBe(true)
})

eachStore('delete with one entry empties the queue, with several removes exactly the chosen one', async (env) => {
  const r = await busy(env)
  const id = r.conversation('t1@mac')
  await r.send('t1@mac', 'a one')
  const remove = r.input.actions['held.delete']
  const first = (await heldBlock(r)).entries[0]
  if (first === undefined) throw new Error('no entry')
  expect(await remove?.({ type: 'held.delete', conversationId: id, entryId: first.id })).toEqual({ ok: true })
  expect((await heldMessage(r))?.blocks).toEqual([{ type: 'notice', code: 'held_cleared' }])
  await stop(r)
  expect(r.commands('mac', 'inbound')).toEqual([])
})

eachStore('deleting one of several renumbers and a repeated delete is stale', async (env) => {
  const r = await busy(env)
  const id = r.conversation('t1@mac')
  for (const text of ['a one', 'b two', 'c three']) await r.send('t1@mac', text)
  const entries = (await heldBlock(r)).entries
  const second = entries[1]
  if (second === undefined) throw new Error('no entry')
  const remove = r.input.actions['held.delete']
  expect(await remove?.({ type: 'held.delete', conversationId: id, entryId: second.id })).toEqual({ ok: true })
  expect(await texts(r)).toEqual(['a one', 'c three'])
  expect(await remove?.({ type: 'held.delete', conversationId: id, entryId: second.id })).toEqual({ ok: false, code: 'action_stale' })
  await stop(r)
  expect(r.commands('mac', 'inbound')[0]?.args.text).toBe('a one\n\nc three')
})

eachStore('send now delivers the joined queue while the session is busy, once', async (env) => {
  const r = await busy(env)
  const id = r.conversation('t1@mac')
  await r.send('t1@mac', 'first')
  await r.send('t1@mac', 'second')
  const now = r.input.actions['held.sendNow']
  expect(await now?.({ type: 'held.sendNow', conversationId: id })).toEqual({ ok: true })
  expect(r.commands('mac', 'inbound')).toEqual([{ name: 'inbound', args: { tag: 't1', text: 'first\n\nsecond' } }])
  expect(await now?.({ type: 'held.sendNow', conversationId: id })).toEqual({ ok: false, code: 'action_stale' })
  expect(r.commands('mac', 'inbound')).toHaveLength(1)
})

eachStore('editing a queued message replaces that entry, one that already left says so, others are ignored', async (env) => {
  const r = await busy(env)
  const id = r.conversation('t1@mac')
  await r.send('t1@mac', 'first')
  await r.send('t1@mac', 'second')
  const [one, two] = (await r.all('t1@mac')).filter((m) => m.author.kind === 'user')
  if (one === undefined || two === undefined) throw new Error('missing user messages')
  expect(await r.input.intents.userEdit({ type: 'userEdit', messageId: two.id, text: 'second fixed' })).toEqual({ ok: true })
  expect(await texts(r)).toEqual(['first', 'second fixed'])
  const first = (await heldBlock(r)).entries[0]
  if (first === undefined) throw new Error('no entry')
  await r.input.actions['held.delete']?.({ type: 'held.delete', conversationId: id, entryId: first.id })
  expect(await r.input.intents.userEdit({ type: 'userEdit', messageId: one.id, text: 'first again' })).toEqual({ ok: false, code: 'held_edit_gone' })
  expect((await r.store.messages.get(one.id))?.blocks).toEqual([{ type: 'markdown', text: 'first' }])
  await stop(r)
  expect(r.commands('mac', 'inbound')[0]?.args.text).toBe('second fixed')
})

eachStore('duplicate and contained entries are warned about, never blocked', async (env) => {
  const r = await busy(env)
  await r.send('t1@mac', 'Fix  the Bug')
  await r.send('t1@mac', 'something else')
  expect((await heldBlock(r)).similar).toEqual([])
  await r.send('t1@mac', ' fix the bug ')
  expect((await heldBlock(r)).similar).toEqual([[1, 3]])
  await r.send('t1@mac', 'else')
  expect((await heldBlock(r)).similar).toEqual([
    [1, 3],
    [2, 4],
  ])
  await stop(r)
  expect(r.commands('mac', 'inbound')[0]?.args.text).toBe('Fix  the Bug\n\nsomething else\n\n fix the bug \n\nelse')
})

eachStore('a context-full turn marks the queue stalled instead of promising delivery', async (env) => {
  const r = await busy(env)
  await r.send('t1@mac', 'waiting')
  await r.mirror('mac', 't1', [{ kind: 'too_long', id: 'q1' }])
  await r.flow.settled()
  expect((await heldBlock(r)).stalled).toBe(true)
  expect(r.commands('mac', 'inbound')).toEqual([])
})

eachStore('a session that ends with a queue reports the undelivered messages and clears it', async (env) => {
  const r = await busy(env)
  await r.send('t1@mac', 'first')
  await r.send('t1@mac', 'second')
  await r.flow.onBridge({ ...r.session('t1@mac'), connected: false, status: 'ended' })
  await r.flow.settled()
  expect((await heldMessage(r))?.blocks).toEqual([{ type: 'notice', code: 'held_lost', params: { count: 2 } }])
  expect(await r.store.held.entries(r.conversation('t1@mac'))).toEqual([])
  expect(r.commands('mac', 'inbound')).toEqual([])
})

eachStore('a dropped machine keeps the queue and it is delivered when the session comes back alive', async (env) => {
  const r = await busy(env)
  await r.send('t1@mac', 'first')
  r.agents.mac?.side.close()
  await until(() => r.input.held.isKept(r.conversation('t1@mac')))
  expect(await r.store.held.entries(r.conversation('t1@mac'))).toHaveLength(1)
  await r.start('mac', [snap('t1', { sessionId: SID_A, status: 'busy' })])
  await until(() => r.session('t1@mac').connected)
  await r.flow.settled()
  await stop(r)
  expect(r.commands('mac', 'inbound')).toEqual([{ name: 'inbound', args: { tag: 't1', text: 'first' } }])
})

eachStore('a dropped machine whose session comes back ended loses the queue with a notice', async (env) => {
  const r = await busy(env)
  await r.send('t1@mac', 'first')
  r.agents.mac?.side.close()
  await until(() => r.input.held.isKept(r.conversation('t1@mac')))
  await r.start('mac', [])
  await until(() => r.links.isOnline('mac'))
  await r.flow.settled()
  await until(async () => (await heldMessage(r))?.blocks[0]?.type === 'notice')
  expect((await heldMessage(r))?.blocks).toEqual([{ type: 'notice', code: 'held_lost', params: { count: 1 } }])
  expect(await r.store.held.entries(r.conversation('t1@mac'))).toEqual([])
})

eachStore('held queue survives restart', async (env) => {
  const first = await busy(env)
  await first.send('t1@mac', 'first')
  await first.send('t1@mac', 'second')
  const conversationId = first.conversation('t1@mac')
  await first.store.close()
  const again = await inputRig(env)
  expect(await again.input.held.count(conversationId)).toBe(2)
  await again.start('mac', [snap('t1', { sessionId: SID_A, status: 'busy' })])
  await until(() => again.session('t1@mac').connected)
  await again.flow.settled()
  expect(await again.store.held.entries(conversationId)).toHaveLength(2)
  const entry = (await again.store.held.entries(conversationId))[0]
  expect(entry?.text).toBe('first')
  await again.input.actions['held.sendNow']?.({ type: 'held.sendNow', conversationId })
  expect(again.commands('mac', 'inbound')).toEqual([{ name: 'inbound', args: { tag: 't1', text: 'first\n\nsecond' } }])
  const message = (await again.store.messages.page(conversationId, { limit: 50 })).find(
    (m) => m.blocks[0]?.type === 'notice' && m.blocks[0].code === 'held_sent',
  )
  expect(message?.blocks).toEqual([{ type: 'notice', code: 'held_sent', params: { count: 2 } }])
})

eachStore('a restored queue is dropped when the session returns ended', async (env) => {
  const first = await busy(env)
  await first.send('t1@mac', 'first')
  const conversationId = first.conversation('t1@mac')
  await first.store.close()
  const again = await inputRig(env)
  await again.start('mac', [snap('t1', { sessionId: SID_A, status: 'ended', connected: false })])
  const lost = async () =>
    (await again.store.messages.page(conversationId, { limit: 50 })).some((m) => m.blocks[0]?.type === 'notice' && m.blocks[0].code === 'held_lost')
  await until(lost)
  expect(await again.store.held.entries(conversationId)).toEqual([])
})

eachStore('messages held while a replace rollover runs move to the successor before the old session ends and wait for its note turn', async (env) => {
  const r = await busy(env)
  await r.send('t1@mac', 'first')
  await r.send('t1@mac', 'second')
  await r.directory.upsert('mac', snap('t2', { sessionId: SID_B, status: 'idle' }))
  await r.flow.onRollover('mac', 't1', 'x', 't2')
  await r.flow.settled()
  expect(r.commands('mac', 'inbound')).toEqual([])
  expect(await r.store.held.entries(r.conversation('t1@mac'))).toEqual([])
  expect(await r.store.held.entries(r.conversation('t2@mac'))).toHaveLength(2)
  await r.flow.onBridge({ ...r.session('t1@mac'), connected: false, status: 'ended' })
  await r.flow.settled()
  const old = (await r.all('t1@mac')).flatMap((m) => m.blocks).filter((b) => b.type === 'notice')
  expect(old.map((b) => b.code)).not.toContain('held_lost')
  await r.hook('mac', 't2', 'Stop', {}, snap('t2', { sessionId: SID_B, status: 'idle' }))
  await r.flow.settled()
  expect(r.commands('mac', 'inbound')).toEqual([{ name: 'inbound', args: { tag: 't2', text: 'first\n\nsecond' } }])
})

eachStore('an ended session with no rollover reported still loses its held messages', async (env) => {
  const r = await busy(env)
  await r.send('t1@mac', 'first')
  await r.flow.onBridge({ ...r.session('t1@mac'), connected: false, status: 'ended' })
  await r.flow.settled()
  expect(await r.store.held.entries(r.conversation('t1@mac'))).toEqual([])
  const codes = (await r.all('t1@mac')).flatMap((m) => m.blocks).flatMap((b) => (b.type === 'notice' ? [b.code] : []))
  expect(codes).toContain('held_lost')
})

eachStore('a rollover that keeps the old session leaves its held messages there', async (env) => {
  const r = await busy(env)
  await r.send('t1@mac', 'first')
  await r.directory.upsert('mac', snap('t2', { sessionId: SID_B, status: 'idle' }))
  await r.flow.onRollover('mac', 't1', 'x', 't2', undefined, true)
  await r.flow.settled()
  expect(await r.store.held.entries(r.conversation('t1@mac'))).toHaveLength(1)
  expect(await r.store.held.entries(r.conversation('t2@mac'))).toEqual([])
})

eachStore('messages moved to a successor that is already near full keep what fits and report the rest as lost', async (env) => {
  const r = await busy(env, { maxEntries: 2 })
  await r.directory.upsert('mac', snap('t2', { sessionId: SID_B, status: 'busy' }))
  await r.flow.settled()
  await r.send('t2@mac', 'already')
  await r.send('t1@mac', 'first')
  await r.send('t1@mac', 'second')
  await r.flow.onRollover('mac', 't1', 'x', 't2')
  await r.flow.settled()
  expect((await r.store.held.entries(r.conversation('t2@mac'))).map((e) => e.text)).toEqual(['already', 'first'])
  expect(await r.store.held.entries(r.conversation('t1@mac'))).toEqual([])
  const codes = (await r.all('t1@mac')).flatMap((m) => m.blocks).flatMap((b) => (b.type === 'notice' ? [b.code] : []))
  expect(codes).toContain('held_lost')
})

eachStore('a failed rollover that left the session ended still reports the lost messages', async (env) => {
  const r = await busy(env)
  await r.send('t1@mac', 'first')
  await r.directory.upsert('mac', snap('t1', { sessionId: SID_A, status: 'ended', connected: false }))
  await r.flow.onBridge(r.session('t1@mac'))
  await r.flow.settled()
  await r.flow.onRolloverFailed('mac', 't1', 'claude', { code: 'rollover_hello_timeout' })
  await r.flow.settled()
  expect(await r.store.held.entries(r.conversation('t1@mac'))).toEqual([])
  const codes = (await r.all('t1@mac')).flatMap((m) => m.blocks).flatMap((b) => (b.type === 'notice' ? [b.code] : []))
  expect(codes).toContain('held_lost')
})

const deliveryOf = async (r: InputRig) => (await r.all('t1@mac')).filter((m) => m.author.kind === 'user').map((m) => m.delivery)

eachStore('held messages stay stored until the joined inbound is acknowledged, then every one turns delivered', async (env) => {
  const r = await busy(env)
  await r.send('t1@mac', 'first')
  await r.send('t1@mac', 'second')
  expect(await deliveryOf(r)).toEqual(['stored', 'stored'])
  await stop(r)
  expect(await deliveryOf(r)).toEqual(['delivered', 'delivered'])
})

eachStore(
  'messages held during a rollover stay stored in the old conversation and turn delivered, with their own ids, once the successor receives them',
  async (env) => {
    const r = await busy(env)
    await r.send('t1@mac', 'first')
    await r.send('t1@mac', 'second')
    const mine = (await r.all('t1@mac')).filter((m) => m.author.kind === 'user').map((m) => m.id)
    await r.directory.upsert('mac', snap('t2', { sessionId: SID_B, status: 'idle' }))
    await r.flow.onRollover('mac', 't1', 'x', 't2')
    await r.flow.settled()
    expect(await deliveryOf(r)).toEqual(['stored', 'stored'])
    expect((await r.store.held.entries(r.conversation('t2@mac'))).map((e) => e.messageId)).toEqual(mine)
    await r.hook('mac', 't2', 'Stop', {}, snap('t2', { sessionId: SID_B, status: 'idle' }))
    await r.flow.settled()
    expect(r.commands('mac', 'inbound')).toHaveLength(1)
    const after = (await r.all('t1@mac')).filter((m) => m.author.kind === 'user')
    expect(after.map((m) => [m.id, m.delivery])).toEqual(mine.map((id) => [id, 'delivered']))
  },
)

eachStore('a failing delivery mark does not keep the sent messages in the queue', async (env) => {
  const r = await busy(env)
  await r.send('t1@mac', 'first')
  const update = r.records.updateMessage.bind(r.records)
  r.records.updateMessage = (id, patch) => (patch.delivery === undefined ? update(id, patch) : Promise.reject(new Error('db down')))
  await stop(r)
  expect(await r.store.held.entries(r.conversation('t1@mac'))).toEqual([])
  await stop(r)
  expect(r.commands('mac', 'inbound')).toHaveLength(1)
  expect(await deliveryOf(r)).toEqual(['stored'])
})
