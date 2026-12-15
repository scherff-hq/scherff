import { afterEach, describe, expect, test } from 'bun:test'
import { callHandoff } from '../src/index'
import { baseEvents, postJson, setupApi, stopApis } from './support/local'

afterEach(stopApis)

describe('handoff mcp tool', () => {
  test('callHandoff posts the tag and the note text', async () => {
    const seen: { tag: string; note: string }[] = []
    const result = await callHandoff(
      (body) => {
        seen.push(body)
        return Promise.resolve({ ok: true, title: 'X' })
      },
      't1',
      { note: 'where things stand' },
    )
    expect(seen).toEqual([{ tag: 't1', note: 'where things stand' }])
    expect(result).toEqual({ content: [{ type: 'text', text: 'handed off to X' }] })
  })

  test('callHandoff without a note is an error', async () => {
    const result = await callHandoff(() => Promise.resolve({ ok: true }), 't1', {})
    expect(result.isError).toBe(true)
  })

  test('callHandoff reports a refusal from the agent', async () => {
    const result = await callHandoff(() => Promise.resolve({ ok: false, error: 'internal' }), 't1', { note: 'n' })
    expect(result).toEqual({ content: [{ type: 'text', text: 'not handed off: internal' }], isError: true })
  })
})

describe('POST /handoff', () => {
  test('POST /handoff reaches onHandoff', async () => {
    const seen: string[][] = []
    const { endpoint } = await setupApi({
      onHandoff: (tag, notePath) => {
        seen.push([tag, notePath])
        return Promise.resolve({ ok: true, title: 'next' })
      },
    })
    const r = await postJson(endpoint, '/handoff', { tag: 't1', notePath: '/n.md' })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, title: 'next' })
    expect(seen).toEqual([['t1', '/n.md']])
  })

  test('POST /handoff with note text reaches onHandoffNote', async () => {
    const seen: string[][] = []
    const { endpoint } = await setupApi({
      onHandoffNote: (tag, note) => {
        seen.push([tag, note])
        return Promise.resolve({ ok: true, title: 'next' })
      },
    })
    const r = await postJson(endpoint, '/handoff', { tag: 't1', note: 'the note' })
    expect(await r.json()).toEqual({ ok: true, title: 'next' })
    expect(seen).toEqual([['t1', 'the note']])
  })

  test('POST /handoff with a bad body answers 400', async () => {
    const { endpoint } = await setupApi(baseEvents())
    expect((await postJson(endpoint, '/handoff', { tag: 't1' })).status).toBe(400)
    expect((await postJson(endpoint, '/handoff', { tag: 't1', notePath: '/n.md', note: 'x' })).status).toBe(400)
    expect((await postJson(endpoint, '/handoff', 'not json')).status).toBe(400)
  })

  test('POST /handoff answers not_implemented when nothing handles it', async () => {
    const { endpoint } = await setupApi()
    expect(await (await postJson(endpoint, '/handoff', { tag: 't1', notePath: '/n.md' })).json()).toEqual({ ok: false, error: 'not_implemented' })
  })

  test('POST /handoff turns a failing handler into an internal error', async () => {
    const { endpoint } = await setupApi({ onHandoff: () => Promise.reject(new Error('boom')) })
    expect(await (await postJson(endpoint, '/handoff', { tag: 't1', notePath: '/n.md' })).json()).toEqual({ ok: false, error: 'internal' })
  })
})
