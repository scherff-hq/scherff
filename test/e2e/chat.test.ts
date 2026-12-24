import { expect } from 'bun:test'
import { createConnectionSecrets, createCore, saveConnections } from '@scherff/core'
import { FakePlugin } from '../../packages/core/test/support/fake-plugin'
import { rejection, until } from '../../packages/core/test/support/helpers'
import { eachStore } from '../../packages/core/test/support/stores'
import { hubConfig, world } from './support'

const ID = 'abcd1234'

function fakeService() {
  const asked: unknown[] = []
  let aborted = false
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      if (req.method === 'GET') return Response.json({ data: [{ id: 'small', context_length: 8000 }] })
      asked.push(await req.json())
      const first = asked.length === 1
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const chunk = { choices: [{ delta: { content: 'hello from the hub' }, finish_reason: first ? 'stop' : null }] }
          controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(chunk)}\n\n`))
          if (first) controller.close()
        },
        cancel() {
          aborted = true
        },
      })
      req.signal.addEventListener('abort', () => {
        aborted = true
      })
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  return { url: `http://127.0.0.1:${String(server.port)}/v1`, asked, aborted: () => aborted, stop: () => server.stop(true) }
}

eachStore('a hub with no machine answers a chat and stops cleanly in the middle of an answer', async (env) => {
  const model = fakeService()
  const store = await env.open()
  await saveConnections(store.settings, [{ id: ID, kind: 'openai', label: 'Local', off: [], baseUrl: model.url, wire: 'chat' }])
  await createConnectionSecrets(env.home).replace(ID, { headers: {}, env: {} })
  await store.close()
  const w = await world(env)
  const ctx = w.adapter.ctx
  if (ctx === undefined) throw new Error('adapter not started')
  await until(async () => (await ctx.dashboard()).chat?.connections[0]?.models.length === 1)
  const started = await w.act({ type: 'plugin.action', plugin: 'chat', kind: 'start', payload: { connectionId: ID, model: 'small' } })
  if (!started.ok || started.conversationId === undefined) throw new Error('no chat')
  const id = started.conversationId
  expect((await ctx.send({ type: 'userMessage', conversationId: id, text: 'hi' })).ok).toBe(true)
  await until(async () => (await w.messages(id)).some((m) => m.author.kind === 'plugin' && m.notify))
  expect((await ctx.send({ type: 'userMessage', conversationId: id, text: 'again' })).ok).toBe(true)
  await until(async () => (await w.messages(id)).filter((m) => m.author.kind === 'plugin').length === 2)
  await w.stop()
  await until(() => model.aborted())
  expect(model.asked).toHaveLength(2)
  await model.stop()
})

eachStore('a configured plugin cannot take the name chat', async (env) => {
  const core = createCore({ home: env.home, config: hubConfig(env), plugins: [new FakePlugin('chat')] })
  expect((await rejection(core.start())).message).toBe('duplicate adapter or plugin id chat')
  await core.stop()
})
