import { expect } from 'bun:test'
import type { MirrorEvent } from '@scherff/protocol'
import { until } from '../support/helpers'
import { SID_A, SID_B } from '../support/sessions'
import { eachStore } from '../support/stores'
import { flowRig, snap } from './support'

const call = (i: number): MirrorEvent => ({ kind: 'tool_call', id: `c${String(i)}`, tool: 'Bash', summary: `$ step ${String(i)}` })
const result = (i: number, output = 'ok', isError = false): MirrorEvent => ({ kind: 'tool_result', id: `c${String(i)}`, tool: 'Bash', output, isError })

async function started(env: Parameters<typeof flowRig>[0]) {
  const r = await flowRig(env)
  r.connect('mac', [snap('t1', { sessionId: SID_A, name: 'feat' })])
  await until(() => r.directory.get('t1@mac')?.conversationId !== undefined)
  return r
}

eachStore('level text posts no status card and no results, only text', async (env) => {
  const r = await started(env)
  await r.store.settings.setMirror('text')
  await r.mirror('mac', 't1', [{ kind: 'text', text: 'hello' }, call(1), result(1)])
  expect(await r.blocks('t1@mac')).toEqual([[{ type: 'markdown', text: 'hello' }]])
})

eachStore('level summary keeps one status card per turn that follows each call and result', async (env) => {
  const r = await started(env)
  expect(await r.store.settings.mirror()).toBe('summary')
  await r.mirror('mac', 't1', [{ kind: 'text', text: 'hello' }, call(1), call(2)])
  await r.mirror('mac', 't1', [result(1, 'x'.repeat(4000)), result(2, 'bad', true)])
  const messages = await r.messages('t1@mac')
  expect(messages.map((m) => m.blocks[0]?.type)).toEqual(['markdown', 'status'])
  expect(messages[1]?.blocks).toEqual([
    {
      type: 'status',
      calls: [
        { id: 'c1', tool: 'Bash', summary: '$ step 1', state: 'done' },
        { id: 'c2', tool: 'Bash', summary: '$ step 2', state: 'error' },
      ],
    },
  ])
  expect(messages[1]?.editedAt).toBeUndefined()
})

eachStore('level full also posts the results and a result after the stop still ticks the old card', async (env) => {
  const r = await started(env)
  await r.store.settings.setMirror('full')
  await r.mirror('mac', 't1', [call(1)])
  await r.hook('mac', 't1', 'Stop')
  await r.flow.settled()
  await r.mirror('mac', 't1', [result(1, 'late output'), call(2)])
  const messages = (await r.messages('t1@mac')).filter((m) => m.blocks[0]?.type !== 'notice')
  expect(messages.map((m) => m.blocks[0]?.type)).toEqual(['status', 'code', 'status'])
  expect(messages[0]?.blocks[0]).toMatchObject({ calls: [{ id: 'c1', state: 'done' }] })
  expect(messages[1]?.blocks).toEqual([{ type: 'code', text: 'late output' }])
  expect(messages[2]?.blocks[0]).toMatchObject({ calls: [{ id: 'c2', state: 'running' }] })
})

eachStore('mirror text is silent in both modes and a terminal prompt is the user and is clipped', async (env) => {
  const r = await started(env)
  for (const mode of ['desk', 'away'] as const) {
    await r.store.settings.setMode(mode)
    await r.mirror('mac', 't1', [{ kind: 'text', text: mode }, call(1)])
  }
  await r.mirror('mac', 't1', [{ kind: 'prompt', text: 'p'.repeat(6000) }])
  const messages = await r.messages('t1@mac')
  expect(messages.every((m) => !m.notify)).toBe(true)
  const prompt = messages.at(-1)
  expect(prompt?.author).toEqual({ kind: 'user' })
  const text = prompt?.blocks[0]
  expect(text?.type === 'markdown' && Array.from(text.text).length).toBe(3500)
  expect(text?.type === 'markdown' && text.text.endsWith('…')).toBe(true)
})

eachStore('mirror events of a stale or unknown session are dropped and the same tag on two machines stays apart', async (env) => {
  const r = await started(env)
  r.connect('srv', [snap('t1', { sessionId: SID_B })])
  await until(() => r.directory.get('t1@srv')?.conversationId !== undefined)
  await r.mirror('mac', 't1', [{ kind: 'text', text: 'on mac' }])
  await r.mirror('srv', 't1', [{ kind: 'text', text: 'on srv' }])
  await r.mirror('mac', 'zz', [{ kind: 'text', text: 'nobody' }])
  expect(await r.blocks('t1@mac')).toEqual([[{ type: 'markdown', text: 'on mac' }]])
  expect(await r.blocks('t1@srv')).toEqual([[{ type: 'markdown', text: 'on srv' }]])
  r.connect('srv', [snap('t9', { sessionId: SID_A })])
  await until(() => r.directory.get('t9@srv') !== undefined)
  expect(r.directory.isStale(r.session('t9@srv'))).toBe(true)
  await r.mirror('srv', 't9', [{ kind: 'text', text: 'stale' }])
  await until(async () => (await r.blocks('t1@mac')).length === 2)
  expect(await r.blocks('t1@mac')).toEqual([[{ type: 'markdown', text: 'on mac' }], [{ type: 'notice', code: 'handed_off', params: { machine: 'MacBook' } }]])
})

eachStore('a terminal prompt carries origin terminal', async (env) => {
  const r = await started(env)
  await r.mirror('mac', 't1', [
    { kind: 'prompt', text: 'typed in the terminal' },
    { kind: 'text', text: 'reply' },
  ])
  const [prompt, reply] = await r.messages('t1@mac')
  expect([prompt?.author, prompt?.origin]).toEqual([{ kind: 'user' }, 'terminal'])
  expect(reply?.origin).toBeUndefined()
})

eachStore('a thought shows as a quote block only at level full, in order before the reply', async (env) => {
  const r = await started(env)
  const events: MirrorEvent[] = [
    { kind: 'thought', text: 'planning the change' },
    { kind: 'text', text: 'done it' },
  ]
  await r.store.settings.setMirror('full')
  await r.mirror('mac', 't1', events)
  expect(await r.blocks('t1@mac')).toEqual([[{ type: 'quote', text: 'planning the change' }], [{ type: 'markdown', text: 'done it' }]])
})

eachStore('a thought never shows at level summary or text', async (env) => {
  const r = await started(env)
  for (const level of ['summary', 'text'] as const) {
    await r.store.settings.setMirror(level)
    await r.mirror('mac', 't1', [
      { kind: 'thought', text: `secret ${level}` },
      { kind: 'text', text: level },
    ])
  }
  expect(await r.blocks('t1@mac')).toEqual([[{ type: 'markdown', text: 'summary' }], [{ type: 'markdown', text: 'text' }]])
})

eachStore('an empty thought posts nothing even at level full', async (env) => {
  const r = await started(env)
  await r.store.settings.setMirror('full')
  await r.mirror('mac', 't1', [{ kind: 'thought', text: '  \n ' }])
  expect(await r.blocks('t1@mac')).toEqual([])
})
