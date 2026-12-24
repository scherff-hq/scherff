import { describe, expect } from 'bun:test'
import { saveConnections } from '../../src/index'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { LOCAL, WORK, chatRig } from './support'
import type { ChatRig, Turn } from './support'

const retryOf = (id: string) => ({ type: 'plugin.action' as const, plugin: 'chat', kind: 'retry', payload: { conversationId: id } })

async function failWith(r: ChatRig, break_: (turn: Turn) => void): Promise<{ id: string; notice: string[] }> {
  const id = await r.start()
  await r.say(id, 'go')
  break_(await r.models.next())
  await r.idle(id)
  const [answer] = await r.answers(id)
  expect(answer?.notify).toBe(true)
  expect(answer?.actions.flat().map((b) => [b.action, b.label])).toEqual([[retryOf(id), { text: '🔁 Retry' }]])
  return { id, notice: r.textOf(answer) }
}

describe('a failed answer', () => {
  const cases: [string, (turn: Turn) => void, string][] = [
    [
      'a rejected key',
      (t) => {
        t.refuse(401, 'authentication_error', 'invalid x-api-key')
      },
      '⚠️ The provider rejected the key of this connection',
    ],
    [
      'a reached limit',
      (t) => {
        t.refuse(429, 'rate_limit_error', 'slow down')
      },
      '⚠️ The limit of this connection was reached',
    ],
    [
      'an overloaded service',
      (t) => {
        t.refuse(529, 'overloaded_error', 'busy')
      },
      '⚠️ The model service could not be reached',
    ],
    [
      'a too long chat',
      (t) => {
        t.refuse(400, 'invalid_request_error', 'prompt is too long: 9 > 8')
      },
      '⚠️ This chat is too long for the model',
    ],
    [
      'another refusal',
      (t) => {
        t.refuse(400, 'invalid_request_error', 'no such model')
      },
      '⚠️ The answer failed: no such model',
    ],
    [
      'an error event',
      (t) => {
        t.event('error', { error: { type: 'overloaded_error', message: 'x' } })
      },
      '⚠️ The model service could not be reached',
    ],
  ]
  for (const [name, break_, notice] of cases) {
    eachStore(`${name} leaves a clear notice with a retry button`, async (env) => {
      const r = await chatRig(env)
      expect((await failWith(r, break_)).notice).toEqual([notice])
      await r.done()
      expect(r.models.turns).toHaveLength(1)
    })
  }

  eachStore('retry asks the same connection again and only after a failure', async (env) => {
    const r = await chatRig(env)
    const { id } = await failWith(r, (t) => {
      t.say('half')
      t.event('error', { error: { type: 'api_error', message: 'broke' } })
    })
    const button = (await r.answers(id))[0]?.actions[0]?.[0]
    expect(await r.intent({ type: 'invokeAction', actionId: button?.id ?? '' })).toEqual({ ok: true })
    const second = await r.models.next()
    expect(second.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'go' }] }])
    expect(await r.act('retry', { conversationId: id })).toEqual({ ok: false, code: 'session_busy' })
    second.reply('done')
    await r.idle(id)
    expect((await r.answers(id)).map((m) => [r.textOf(m), m.actions])).toEqual([
      [['half', '⚠️ The answer failed: broke'], []],
      [['done'], []],
    ])
    expect(await r.act('retry', { conversationId: id })).toEqual({ ok: false, code: 'action_stale' })
    await r.done()
    expect(r.models.turns.map((t) => t.url)).toEqual(Array.from({ length: 2 }, () => 'https://api.anthropic.com/v1/messages'))
  })

  eachStore('a removed connection is reported and no other one is used', async (env) => {
    const r = await chatRig(env)
    const id = await r.start()
    await saveConnections(r.store.settings, [LOCAL])
    await r.say(id, 'go')
    await until(async () => (await r.answers(id)).length === 1)
    await r.idle(id)
    expect(r.textOf((await r.answers(id))[0])).toEqual(['⚠️ The connection of this chat was removed; choose another model'])
    await saveConnections(r.store.settings, [WORK, LOCAL])
    await r.done()
    expect(r.models.turns).toEqual([])
  })
})

describe('a restart during an answer', () => {
  eachStore('the unfinished message says it was interrupted and nothing is asked again', async (env) => {
    const r = await chatRig(env)
    const id = await r.start()
    const silent = await r.start()
    await r.say(id, 'go')
    const turn = await r.models.next()
    turn.say('half')
    await until(async () => (await r.answers(id)).length === 1)
    await r.say(silent, 'wait')
    const waiting = await r.models.next()
    await r.restart()
    expect([turn.aborted, waiting.aborted]).toEqual([true, true])
    const note = '⚠️ The answer was interrupted because the hub restarted'
    for (const [chat, text] of [
      [id, ['half', note]],
      [silent, [note]],
    ] as const) {
      const [answer] = await r.answers(chat)
      expect([r.textOf(answer), answer?.notify, answer?.actions.flat()[0]?.action]).toEqual([[...text], true, retryOf(chat)])
      expect(await r.answers(chat)).toHaveLength(1)
    }
    expect(r.models.turns).toHaveLength(2)
    await r.restart()
    expect(await r.answers(id)).toHaveLength(1)
    expect(await r.act('retry', { conversationId: id })).toEqual({ ok: true })
    ;(await r.models.next()).reply('whole')
    await r.idle(id)
    await r.done()
  })

  eachStore('a message queued before the previous answer began does not hide a later interruption', async (env) => {
    const r = await chatRig(env)
    const id = await r.start()
    await r.say(id, 'one')
    const first = await r.models.next()
    await r.say(id, 'two')
    first.reply('a')
    await r.models.next()
    await r.restart()
    expect((await r.answers(id)).map(r.textOf)).toEqual([['a'], ['⚠️ The answer was interrupted because the hub restarted']])
    await r.done()
  })
})
