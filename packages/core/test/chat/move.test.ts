import { describe, expect } from 'bun:test'
import { live } from '../control/support'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { chatRig } from './support'
import type { ChatRig } from './support'

const move = (conversationId: string) => ({ conversationId, machineId: 'mac', cwd: '/w/new' })

async function answered(r: ChatRig): Promise<string> {
  const id = await r.start()
  await r.say(id, 'plan the trip')
  ;(await r.models.next()).reply('to the sea')
  await r.idle(id)
  return id
}

describe('moving a chat to a machine', () => {
  eachStore('the chat becomes a session that gets the history as a file, and the chat lets go', async (env) => {
    const r = await chatRig(env)
    let history = ''
    await r.up('mac', {
      handlers: {
        launch: () => {
          setTimeout(() => {
            r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: live('n1', { cwd: '/w/new' }) } })
          }, 10)
          return { tag: 'n1' }
        },
        filePut: (args) => {
          history += Buffer.from(args.data, 'base64').toString()
          return { path: `/tmp/${args.name}` }
        },
      },
    })
    const id = await answered(r)
    expect(await r.act('move', move(id))).toEqual({ ok: true, conversationId: id })
    expect(await r.store.conversations.get(id)).toMatchObject({ kind: 'session', title: 'plan the trip', machineId: 'mac' })
    expect(history).toBe('## User\n\nplan the trip\n\n## Assistant\n\nto the sea\n')
    const prompt = 'The attached file is our conversation so far. Read it, then wait for my next message.'
    expect(r.commands('mac', 'inbound').map((c) => c.args.text)).toEqual([`${prompt}\nSent a file: /tmp/chat.md`])
    expect(await r.store.settings.get(`chat:${id}`)).toBeUndefined()
    expect((await r.panel()).conversations).toEqual([])
    expect((await r.intent({ type: 'userMessage', conversationId: id, text: 'and then?' })).ok).toBe(true)
    await r.restart()
    expect(await r.act('stop', { conversationId: id })).toEqual({ ok: false, code: 'invalid_command', params: { field: 'conversationId' } })
    expect((await r.answers(id)).map(r.textOf)).toEqual([['to the sea']])
    expect(r.models.turns).toHaveLength(1)
    await r.done()
  })

  eachStore('a failed start leaves the chat a chat, and messages sent meanwhile are still answered', async (env) => {
    const r = await chatRig(env)
    let fail: () => void = () => undefined
    await r.up('mac', {
      handlers: {
        launch: () =>
          new Promise<never>((_, reject) => {
            fail = () => {
              reject(new Error('no tmux'))
            }
          }),
      },
    })
    const id = await answered(r)
    const moved = r.act('move', move(id))
    await until(() => r.commands('mac', 'launch').length === 1)
    await r.say(id, 'still here?')
    expect(await r.act('move', move(id))).toEqual({ ok: false, code: 'session_busy' })
    fail()
    expect((await moved).ok).toBe(false)
    expect((await r.store.conversations.get(id))?.kind).toBe('plugin')
    ;(await r.models.next()).reply('yes')
    await r.idle(id)
    await r.done()
  })

  eachStore('a chat cannot move while it is answering', async (env) => {
    const r = await chatRig(env)
    await r.up('mac')
    const id = await r.start()
    await r.say(id, 'go')
    const turn = await r.models.next()
    expect(await r.act('move', move(id))).toEqual({ ok: false, code: 'session_busy' })
    expect(r.commands('mac', 'launch')).toEqual([])
    turn.reply('ok')
    await r.done()
  })

  eachStore('a machine that is not there leaves the chat a chat', async (env) => {
    const r = await chatRig(env)
    const id = await answered(r)
    const result = await r.act('move', { conversationId: id, machineId: 'ghost', cwd: '/w' })
    expect(result.ok).toBe(false)
    expect((await r.store.conversations.get(id))?.kind).toBe('plugin')
    expect((await r.panel()).conversations).toHaveLength(1)
    await r.done()
  })
})
