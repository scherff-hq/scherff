import { describe, expect } from 'bun:test'
import { eachStore } from '../support/stores'
import { LOCAL, chatRig } from './support'
import type { ChatRig } from './support'

const bytes = (text: string) => new TextEncoder().encode(text)
const PNG = new Uint8Array([137, 80, 78, 71, 0, 1])

async function systemTexts(r: ChatRig, id: string): Promise<string[]> {
  return (await r.messages(id)).filter((m) => m.author.kind === 'system').flatMap(r.textOf)
}

describe('files in a chat', () => {
  eachStore('images and text files go along and stay readable in later turns', async (env) => {
    const r = await chatRig(env)
    const id = await r.start()
    await r.send(id, 'shot.png', PNG, 'look')
    const first = await r.models.next()
    const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: Buffer.from(PNG).toString('base64') } }
    expect(first.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'look' }, image] }])
    expect((await r.store.conversations.get(id))?.title).toBe('look')
    first.reply('seen')
    await r.idle(id)
    await r.send(id, 'notes.md', bytes('# plan'))
    const second = await r.models.next()
    expect(second.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'look' }, image] },
      { role: 'assistant', content: 'seen' },
      { role: 'user', content: [{ type: 'text', text: 'File notes.md:\n\n# plan' }] },
    ])
    second.reply('read')
    await r.idle(id)
    await r.done()
  })

  eachStore('other and too large files are named in a notice and not asked about', async (env) => {
    const r = await chatRig(env)
    const id = await r.start()
    await r.send(id, 'a.zip', new Uint8Array([80, 75, 0, 0]))
    await r.send(id, 'big.txt', bytes('x'.repeat(200 * 1024 + 1)))
    await r.send(id, 'big.png', new Uint8Array(5 * 1024 * 1024 + 1))
    await r.idle(id)
    expect(await systemTexts(r, id)).toEqual([
      '⚠️ a.zip cannot be read in a chat: only images and text files work',
      '⚠️ big.txt is too large for a chat (images up to 5 MB, text up to 200 KB)',
      '⚠️ big.png is too large for a chat (images up to 5 MB, text up to 200 KB)',
    ])
    expect(r.models.turns).toEqual([])
    await r.say(id, 'hello')
    const turn = await r.models.next()
    expect(turn.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'hello' }] }])
    turn.reply('hi')
    await r.done()
  })
})

describe('a long chat', () => {
  eachStore('the oldest turns are left out above 80% of the context, said once', async (env) => {
    const r = await chatRig(env)
    const id = await r.start(LOCAL, 'small')
    const long = (n: number) => `${String(n)} ${'x'.repeat(1400)}`
    const contents: string[][] = []
    for (const n of [1, 2, 3, 4]) {
      await r.say(id, long(n))
      const turn = await r.models.next()
      contents.push((turn.messages as { content: string }[]).map((m) => m.content.slice(0, 1)))
      const chunk = { choices: [{ delta: { content: `a${String(n)}` }, finish_reason: 'stop' }] }
      turn.raw(new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } }))
      await r.idle(id)
    }
    expect(contents).toEqual([['1'], ['1', 'a', '2'], ['2', 'a', '3'], ['3', 'a', '4']])
    const notes = (await r.answers(id)).map((m) => r.textOf(m).length)
    expect(notes).toEqual([1, 1, 2, 1])
    expect(r.textOf((await r.answers(id))[2])[1]).toBe('ℹ️ This chat is long: the oldest messages are no longer sent to the model')
    await r.done()
  })
})
