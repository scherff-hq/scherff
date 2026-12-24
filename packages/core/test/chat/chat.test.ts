import { describe, expect } from 'bun:test'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { KEY, LOCAL, WORK, chatRig } from './support'

describe('starting a chat', () => {
  eachStore('a chat is a plugin conversation with its connection and model, titled from the first message', async (env) => {
    const r = await chatRig(env)
    const id = await r.start()
    expect(await r.store.conversations.get(id)).toMatchObject({ kind: 'plugin', plugin: 'chat', title: 'New chat', status: 'open' })
    expect(JSON.parse((await r.store.settings.get(`chat:${id}`)) ?? '{}')).toMatchObject({ connectionId: WORK.id, model: 'm' })
    await r.say(id, `${'long words '.repeat(10)}\nsecond line`)
    expect((await r.store.conversations.get(id))?.title).toBe('long words '.repeat(10).slice(0, 60).trim())
    ;(await r.models.next()).reply('ok')
    await r.idle(id)
    await r.say(id, 'another')
    expect((await r.store.conversations.get(id))?.title).toStartWith('long words')
    ;(await r.models.next()).reply('ok')
    await r.done()
  })

  eachStore('a given name stays, and unknown connections and broken payloads are refused', async (env) => {
    const r = await chatRig(env)
    const id = await r.start(WORK, 'm', 'Recipes')
    await r.say(id, 'hello')
    expect((await r.store.conversations.get(id))?.title).toBe('Recipes')
    ;(await r.models.next()).reply('ok')
    expect(await r.act('start', { connectionId: 'ffffffff', model: 'm' })).toEqual({ ok: false, code: 'connection_unknown' })
    expect(await r.act('start', { connectionId: WORK.id })).toEqual({ ok: false, code: 'invalid_command', params: { field: 'model' } })
    expect(await r.act('stop', { conversationId: 'nope' })).toEqual({ ok: false, code: 'invalid_command', params: { field: 'conversationId' } })
    for (const kind of ['stop', 'model', 'close', 'move']) {
      const payload = { conversationId: '01J00000000000000000000999', connectionId: WORK.id, model: 'm', machineId: 'mac', cwd: '/w' }
      expect(await r.act(kind, payload)).toEqual({ ok: false, code: 'invalid_command', params: { field: 'conversationId' } })
    }
    await r.done()
  })
})

describe('answering', () => {
  eachStore('the whole chat goes to the chosen model as a plain Messages request with no tools', async (env) => {
    const r = await chatRig(env)
    const id = await r.start()
    await r.say(id, 'first')
    const first = await r.models.next()
    expect(first.url).toBe('https://api.anthropic.com/v1/messages')
    expect(first.headers['x-api-key']).toBe(KEY)
    expect(Object.keys(first.body).sort()).toEqual(['max_tokens', 'messages', 'model', 'stream'])
    expect(first.body).toMatchObject({ model: 'm', stream: true, messages: [{ role: 'user', content: [{ type: 'text', text: 'first' }] }] })
    first.reply('one')
    await r.idle(id)
    await r.say(id, 'second')
    const second = await r.models.next()
    expect(second.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'first' }] },
      { role: 'assistant', content: 'one' },
      { role: 'user', content: [{ type: 'text', text: 'second' }] },
    ])
    second.reply('two')
    await r.idle(id)
    expect(r.lines.join('\n')).not.toContain('first')
    expect(r.lines.join('\n')).not.toContain(KEY)
    await r.done()
  })

  eachStore('an OpenAI compatible connection is answered through the translation', async (env) => {
    const r = await chatRig(env)
    const id = await r.start(LOCAL, 'small')
    await r.say(id, 'hello')
    const turn = await r.models.next()
    expect(turn.url).toBe('https://api.example.com/v1/chat/completions')
    expect(turn.headers.authorization).toBe(`Bearer ${KEY}`)
    const chunk = { choices: [{ delta: { content: 'hi there' }, finish_reason: 'stop' }] }
    turn.raw(new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } }))
    await r.idle(id)
    expect(r.textOf((await r.answers(id))[0])).toEqual(['hi there'])
    await r.done()
  })

  eachStore('one message grows at most every two seconds and notifies only when finished', async (env) => {
    const r = await chatRig(env)
    const updates: { text: string[]; notify: boolean }[] = []
    r.bus.subscribe(0, (event) => {
      if (event.type !== 'message.created' && event.type !== 'message.updated') return
      if (event.message.author.kind === 'plugin') updates.push({ text: r.textOf(event.message), notify: event.message.notify })
    })
    const id = await r.start()
    await r.say(id, 'go')
    const turn = await r.models.next()
    turn.event('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: 'hidden' } })
    turn.say('A', 1)
    await until(() => updates.length === 1)
    turn.say('B', 1)
    turn.say('C', 1)
    turn.say('D', 2)
    turn.event('ping')
    r.clock.advance(1999)
    expect(updates).toHaveLength(1)
    await until(() => {
      r.clock.advance(2000)
      return updates.some((u) => u.text[0] === 'ABC\n\nD')
    })
    turn.say('E', 2)
    turn.end()
    await r.idle(id)
    await until(() => updates.at(-1)?.notify === true)
    expect(updates[0]).toEqual({ text: ['A'], notify: false })
    expect(updates.filter((u) => u.notify)).toEqual([{ text: ['ABC\n\nDE'], notify: true }])
    expect(await r.answers(id)).toHaveLength(1)
    expect((await r.answers(id))[0]?.editedAt).toBeUndefined()
    await r.done()
  })

  eachStore('a cut or empty answer says so', async (env) => {
    const r = await chatRig(env)
    const id = await r.start()
    await r.say(id, 'go')
    const turn = await r.models.next()
    turn.say('part')
    turn.end('max_tokens')
    await r.idle(id)
    await r.say(id, 'again')
    ;(await r.models.next()).end()
    await r.idle(id)
    const [cut, empty] = await r.answers(id)
    expect(r.textOf(cut)).toEqual(['part', '✂️ The answer was cut at the length limit'])
    expect(r.textOf(empty)).toEqual(['The model sent an empty answer'])
    await r.done()
  })

  eachStore('messages sent meanwhile are answered together afterwards, and chats run side by side', async (env) => {
    const r = await chatRig(env)
    const id = await r.start()
    const other = await r.start()
    await r.say(id, 'first')
    const first = await r.models.next()
    await r.say(id, 'second')
    await r.say(id, 'third')
    await r.say(other, 'elsewhere')
    const beside = await r.models.next()
    expect(beside.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'elsewhere' }] }])
    expect(r.models.turns).toHaveLength(2)
    expect((await r.panel()).conversations.map((c) => c.answering)).toEqual([true, true])
    first.reply('one')
    const second = await r.models.next()
    expect(second.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'first' }] },
      { role: 'assistant', content: 'one' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'second' },
          { type: 'text', text: 'third' },
        ],
      },
    ])
    second.reply('two')
    beside.reply('ok')
    await r.idle(id)
    await r.idle(other)
    expect(r.models.turns).toHaveLength(3)
    await r.done()
  })
})

describe('stop, model and close', () => {
  eachStore('stop ends the request, keeps the text and says so', async (env) => {
    const r = await chatRig(env)
    const id = await r.start()
    expect(await r.act('stop', { conversationId: id })).toEqual({ ok: false, code: 'action_stale' })
    await r.say(id, 'go')
    const turn = await r.models.next()
    turn.say('so far')
    await until(async () => (await r.answers(id)).length === 1)
    expect(await r.act('stop', { conversationId: id })).toEqual({ ok: true })
    await r.idle(id)
    expect(turn.aborted).toBe(true)
    const [answer] = await r.answers(id)
    expect([r.textOf(answer), answer?.notify, answer?.actions]).toEqual([['so far', '⏹ Stopped'], true, []])
    await r.say(id, 'more')
    const next = await r.models.next()
    expect(next.messages).toContainEqual({ role: 'assistant', content: 'so far' })
    expect(await r.act('stop', { conversationId: id })).toEqual({ ok: true })
    await r.idle(id)
    expect(r.textOf((await r.answers(id))[1])).toEqual(['⏹ Stopped'])
    await r.done()
  })

  eachStore('a new model takes over from the next answer', async (env) => {
    const r = await chatRig(env)
    const id = await r.start()
    await r.say(id, 'one')
    const first = await r.models.next()
    expect(await r.act('model', { conversationId: id, connectionId: LOCAL.id, model: 'small' })).toEqual({ ok: true })
    expect(await r.act('model', { conversationId: id, connectionId: 'ffffffff', model: 'm' })).toEqual({ ok: false, code: 'connection_unknown' })
    await r.say(id, 'two')
    first.reply('a')
    const second = await r.models.next()
    expect([first.body.model, second.body.model, second.url]).toEqual(['m', 'small', 'https://api.example.com/v1/chat/completions'])
    expect((await r.panel()).conversations).toEqual([{ conversationId: id, connectionId: LOCAL.id, model: 'small', answering: true }])
    await r.done()
    expect(second.aborted).toBe(true)
  })

  eachStore('close ends the answer and the conversation', async (env) => {
    const r = await chatRig(env)
    const id = await r.start()
    await r.say(id, 'go')
    const turn = await r.models.next()
    expect(await r.act('close', { conversationId: id })).toEqual({ ok: true })
    expect(turn.aborted).toBe(true)
    expect((await r.store.conversations.get(id))?.status).toBe('closed')
    expect((await r.panel()).conversations).toEqual([])
    expect(await r.store.settings.get(`chat:${id}`)).toBeUndefined()
    await r.say(id, 'anyone?')
    await r.done()
    expect(r.models.turns).toHaveLength(1)
  })
})
