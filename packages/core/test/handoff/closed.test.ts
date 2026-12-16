import { expect } from 'bun:test'
import { eachStore } from '../support/stores'
import { assistantLine, REMOTE, userLine, world } from './support'

eachStore(
  'a message to a conversation whose machine is offline offers handoff to the online machines holding the same folder instead of resume',
  async (env) => {
    const w = await world(env)
    await w.dropMac()
    await w.r.send('t1@mac', 'continue please')
    const last = (await w.messages()).at(-1)
    expect(last?.blocks).toEqual([{ type: 'notice', code: 'session_ended' }])
    expect(last?.actions.flat().map((b) => [b.label, b.action])).toEqual([
      [
        { code: 'handoff_button', params: { name: 'Server' } },
        { type: 'session.handoff', conversationId: w.conversation, target: 'srv' },
      ],
    ])
  },
)

eachStore('with no other machine holding the folder an offline conversation offers nothing to tap', async (env) => {
  const w = await world(env, { srvFavorites: [{ label: 'blog', path: '/s/blog' }] })
  await w.dropMac(false)
  await w.r.send('t1@mac', 'continue please')
  const last = (await w.messages()).at(-1)
  expect(last?.blocks).toEqual([{ type: 'notice', code: 'session_ended' }])
  expect(last?.actions).toEqual([])
})

eachStore('a provider without handoff keeps the resume offer even when its machine is offline', async (env) => {
  const w = await world(env, { session: { provider: 'unknown-provider' } })
  await w.dropMac(false)
  await w.r.send('t1@mac', 'continue please')
  expect(
    (await w.messages())
      .at(-1)
      ?.actions.flat()
      .map((b) => b.label),
  ).toEqual([{ code: 'button_resume' }])
})

eachStore('after a core restart a machine that never came back still offers handoff from its saved favorites', async (env) => {
  const w = await world(env)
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
  await w.r.input.intents.userMessage({ type: 'userMessage', conversationId: conversation.id, text: 'continue' }, 'web')
  const last = (await w.r.store.messages.page(conversation.id, { limit: 20 })).at(-1)
  expect(last?.actions.flat().map((b) => b.label)).toEqual([
    { code: 'handoff_button', params: { name: 'MacBook' } },
    { code: 'handoff_button', params: { name: 'Server' } },
  ])
  const button = last?.actions.flat()[1]
  expect(button === undefined ? undefined : await w.r.act(button.action)).toEqual({ ok: true })
  const codes = (await w.r.store.messages.page(conversation.id, { limit: 20 })).flatMap((m) => m.blocks).flatMap((b) => (b.type === 'notice' ? [b.code] : []))
  expect(codes).toEqual(['session_ended', 'handoff_offline'])
})
