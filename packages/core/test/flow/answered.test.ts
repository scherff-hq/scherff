import { expect } from 'bun:test'
import type { Message } from '@scherff/sdk'
import { inputRig } from '../input/support'
import type { InputRig } from '../input/support'
import { until } from '../support/helpers'
import { SID_A, SID_B } from '../support/sessions'
import { eachStore } from '../support/stores'
import { snap } from './support'

const deliveries = async (r: InputRig, key: string) =>
  (await r.all(key)).filter((m) => m.author.kind === 'user').map((m) => [m.blocks[0]?.type === 'markdown' ? m.blocks[0].text : '', m.delivery])

async function started(env: Parameters<typeof inputRig>[0]): Promise<InputRig> {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A }), snap('t2', { sessionId: SID_B })])
  return r
}

async function lastSeq(r: InputRig): Promise<number> {
  return (await r.store.events.after(0, 10_000)).at(-1)?.seq ?? 0
}

async function deliveredAsk(r: InputRig, key: string, text: string): Promise<void> {
  const conversationId = r.conversation(key)
  await r.records.createMessage({ conversationId, author: { kind: 'user' }, blocks: [{ type: 'markdown', text }], delivery: 'delivered' })
}

eachStore('the first turn start after a delivered message turns it read and publishes the update', async (env) => {
  const r = await started(env)
  await r.send('t1@mac', 'hello')
  expect(await deliveries(r, 't1@mac')).toEqual([['hello', 'delivered']])
  const seen: (string | undefined)[] = []
  r.bus.subscribe(await lastSeq(r), (event) => {
    if (event.type === 'message.updated') seen.push(event.message.delivery)
  })
  await r.hook('mac', 't1', 'UserPromptSubmit', { prompt: 'hello' })
  await r.flow.settled()
  expect(await deliveries(r, 't1@mac')).toEqual([['hello', 'read']])
  await until(() => seen.length > 0)
  expect(seen).toEqual(['read'])
})

eachStore('every earlier delivered message of that conversation turns read together, others stay as they were', async (env) => {
  const r = await started(env)
  await deliveredAsk(r, 't1@mac', 'first')
  await deliveredAsk(r, 't1@mac', 'second')
  await r.records.createMessage({
    conversationId: r.conversation('t1@mac'),
    author: { kind: 'user' },
    blocks: [{ type: 'markdown', text: 'held' }],
    delivery: 'stored',
  })
  await deliveredAsk(r, 't2@mac', 'elsewhere')
  await r.hook('mac', 't1', 'UserPromptSubmit', { prompt: 'second' })
  await r.flow.settled()
  expect(await deliveries(r, 't1@mac')).toEqual([
    ['first', 'read'],
    ['second', 'read'],
    ['held', 'stored'],
  ])
  expect(await deliveries(r, 't2@mac')).toEqual([['elsewhere', 'delivered']])
})

eachStore('later turn starts change nothing and publish nothing more', async (env) => {
  const r = await started(env)
  await deliveredAsk(r, 't1@mac', 'first')
  await r.hook('mac', 't1', 'UserPromptSubmit')
  await r.flow.settled()
  const seen: Message[] = []
  r.bus.subscribe(await lastSeq(r), (event) => {
    if (event.type === 'message.updated') seen.push(event.message)
  })
  await r.hook('mac', 't1', 'UserPromptSubmit')
  await r.flow.settled()
  expect(seen).toEqual([])
  expect(await deliveries(r, 't1@mac')).toEqual([['first', 'read']])
})

eachStore('a message delivered after the answer started waits for the next turn start', async (env) => {
  const r = await started(env)
  await deliveredAsk(r, 't1@mac', 'first')
  await r.hook('mac', 't1', 'UserPromptSubmit')
  await r.flow.settled()
  await deliveredAsk(r, 't1@mac', 'second')
  expect(await deliveries(r, 't1@mac')).toEqual([
    ['first', 'read'],
    ['second', 'delivered'],
  ])
  await r.hook('mac', 't1', 'UserPromptSubmit')
  await r.flow.settled()
  expect((await deliveries(r, 't1@mac')).map((d) => d[1])).toEqual(['read', 'read'])
})

eachStore('the read state is stored: a fresh read of the conversation still shows read', async (env) => {
  const r = await started(env)
  await r.send('t1@mac', 'hello')
  await r.hook('mac', 't1', 'UserPromptSubmit')
  await r.flow.settled()
  const stored = await r.store.messages.page(r.conversation('t1@mac'), { limit: 10 })
  expect(stored.find((m) => m.author.kind === 'user')?.delivery).toBe('read')
})

eachStore('an agent that reports no turn start, only text, tools and the stop, leaves the message delivered', async (env) => {
  const r = await started(env)
  await r.send('t1@mac', 'hello')
  await r.mirror('mac', 't1', [
    { kind: 'text', text: 'working' },
    { kind: 'tool_call', id: 'c1', tool: 'Bash', summary: 'ls' },
  ])
  await r.hook('mac', 't1', 'PreToolUse')
  await r.hook('mac', 't1', 'Stop')
  await r.flow.settled()
  expect(await deliveries(r, 't1@mac')).toEqual([['hello', 'delivered']])
})

eachStore('a subagent turn start does not mark the owner message read', async (env) => {
  const r = await started(env)
  await r.send('t1@mac', 'hello')
  await r.hook('mac', 't1', 'UserPromptSubmit', { agent_id: 'sub-1' })
  await r.flow.settled()
  expect(await deliveries(r, 't1@mac')).toEqual([['hello', 'delivered']])
})

eachStore(
  'a message held while busy and delivered after the turn ends turns read at the next turn start although the session wrote after it was typed',
  async (env) => {
    const r = await inputRig(env)
    await r.start('mac', [snap('t1', { sessionId: SID_A, status: 'busy' })])
    await r.send('t1@mac', 'queued')
    await r.mirror('mac', 't1', [{ kind: 'text', text: 'still working on the previous turn' }])
    await r.flow.settled()
    await r.hook('mac', 't1', 'Stop', {}, snap('t1', { sessionId: SID_A, status: 'idle' }))
    await r.flow.settled()
    expect(await deliveries(r, 't1@mac')).toEqual([['queued', 'delivered']])
    await r.hook('mac', 't1', 'UserPromptSubmit', { prompt: 'queued' })
    await r.flow.settled()
    expect(await deliveries(r, 't1@mac')).toEqual([['queued', 'read']])
  },
)

eachStore('a delivered message older than the last session message still turns read at a turn start', async (env) => {
  const r = await started(env)
  await deliveredAsk(r, 't1@mac', 'old')
  await r.mirror('mac', 't1', [{ kind: 'text', text: 'answer' }])
  await r.flow.settled()
  await deliveredAsk(r, 't1@mac', 'new')
  await r.hook('mac', 't1', 'UserPromptSubmit')
  await r.flow.settled()
  expect(await deliveries(r, 't1@mac')).toEqual([
    ['old', 'read'],
    ['new', 'read'],
  ])
})

eachStore('a turn start publishes one update per message it marks and none for deleted messages', async (env) => {
  const r = await started(env)
  await deliveredAsk(r, 't1@mac', 'first')
  await deliveredAsk(r, 't1@mac', 'second')
  await deliveredAsk(r, 't1@mac', 'gone')
  const gone = (await r.all('t1@mac')).find((m) => m.blocks[0]?.type === 'markdown' && m.blocks[0].text === 'gone')
  if (gone === undefined) throw new Error('no message')
  await r.records.deleteMessage(gone.id)
  const seen: string[] = []
  r.bus.subscribe(await lastSeq(r), (event) => {
    if (event.type === 'message.updated') seen.push(`${event.message.id}:${String(event.message.delivery)}`)
  })
  await r.hook('mac', 't1', 'UserPromptSubmit')
  await r.flow.settled()
  const ids = (await r.all('t1@mac')).filter((m) => m.id !== gone.id).map((m) => m.id)
  await until(() => seen.length >= ids.length)
  expect(seen).toEqual(ids.map((id) => `${id}:read`))
  expect((await r.all('t1@mac')).find((m) => m.id === gone.id)?.delivery).toBe('delivered')
})

function gated(): { open(): void; wait: Promise<undefined> } {
  let open: () => void = () => undefined
  const wait = new Promise<undefined>((resolve) => {
    open = () => {
      resolve(undefined)
    }
  })
  return { open, wait }
}

eachStore('a turn start that arrives while the inbound command is still pending runs after the delivery mark and turns the message read', async (env) => {
  const r = await inputRig(env)
  const gate = gated()
  await r.start('mac', [snap('t1', { sessionId: SID_A })], { inbound: () => gate.wait })
  const sent = r.send('t1@mac', 'hello')
  await until(() => r.commands('mac', 'inbound').length === 1)
  await r.hook('mac', 't1', 'UserPromptSubmit', { prompt: 'hello' })
  expect(await deliveries(r, 't1@mac')).toEqual([['hello', 'stored']])
  gate.open()
  await sent
  await r.flow.settled()
  expect(await deliveries(r, 't1@mac')).toEqual([['hello', 'read']])
})

eachStore('a turn start that came before a message was delivered leaves that message delivered', async (env) => {
  const r = await started(env)
  await r.hook('mac', 't1', 'UserPromptSubmit')
  await r.flow.settled()
  await r.send('t1@mac', 'later')
  await r.flow.settled()
  expect(await deliveries(r, 't1@mac')).toEqual([['later', 'delivered']])
})

eachStore('a file sent while busy is turned read by the first turn start processed after its delivery mark, even one that began before it', async (env) => {
  const r = await inputRig(env)
  const gate = gated()
  await r.start('mac', [snap('t1', { sessionId: SID_A, status: 'busy' })], {
    filePut: (a) => (a.done === true ? { path: '/inbox/f.png' } : {}),
    inbound: () => gate.wait,
  })
  const file = (): ReturnType<typeof r.input.intents.uploadFile> =>
    r.input.intents.uploadFile(
      { type: 'uploadFile', conversationId: r.conversation('t1@mac'), name: 'a.png', bytes: new Uint8Array([1, 2, 3]), image: true },
      'web',
    )
  const first = file()
  await until(() => r.commands('mac', 'inbound').length === 1)
  await r.hook('mac', 't1', 'UserPromptSubmit')
  gate.open()
  await first
  await r.flow.settled()
  expect((await r.all('t1@mac')).filter((m) => m.author.kind === 'user').map((m) => m.delivery)).toEqual(['read'])
  await file()
  await r.flow.settled()
  expect((await r.all('t1@mac')).filter((m) => m.author.kind === 'user').map((m) => m.delivery)).toEqual(['read', 'delivered'])
})

eachStore('the published update carries the text as it is at publish time, not at marking time', async (env) => {
  const r = await started(env)
  await deliveredAsk(r, 't1@mac', 'old text')
  const id = (await r.all('t1@mac')).find((m) => m.author.kind === 'user')?.id
  if (id === undefined) throw new Error('no message')
  const mark = r.store.messages.markAnswered.bind(r.store.messages)
  r.store.messages.markAnswered = async (conversationId) => {
    const marked = await mark(conversationId)
    await r.store.messages.update(id, { blocks: [{ type: 'markdown', text: 'new text' }], editedAt: 1 })
    return marked
  }
  const texts: string[] = []
  r.bus.subscribe(await lastSeq(r), (event) => {
    if (event.type === 'message.updated' && event.message.blocks[0]?.type === 'markdown') texts.push(event.message.blocks[0].text)
  })
  await r.hook('mac', 't1', 'UserPromptSubmit')
  await r.flow.settled()
  await until(() => texts.length > 0)
  expect(texts).toEqual(['new text'])
})
