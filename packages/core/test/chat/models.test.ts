import { describe, expect } from 'bun:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createConnectionSecrets, saveConnections } from '../../src/index'
import { until } from '../support/helpers'
import { CONNECTIONS_DIR, CONNECTION_SECRETS_FILE } from '../../src/connections/connection-store'
import { eachStore } from '../support/stores'
import { KEY, LOCAL, WORK, chatRig } from './support'
import type { StoredConnection } from '../../src/index'

const GEMINI: StoredConnection = { id: '99999999', kind: 'gemini', label: 'G', off: [] }
const SIX_HOURS = 6 * 60 * 60 * 1000
const TWO_MINUTES = 2 * 60 * 1000

const lists = (url: string): Response => {
  const query = new URL(url).searchParams
  if (url.includes('anthropic')) {
    return query.has('after_id')
      ? Response.json({ data: [{ id: 'claude-b' }], has_more: false })
      : Response.json({ data: [{ id: 'claude-a', display_name: 'A', max_input_tokens: 200000 }], has_more: true, last_id: 'claude-a' })
  }
  if (url.includes('googleapis')) {
    const one = (name: string) => ({ name: `models/${name}`, supportedGenerationMethods: ['generateContent'], inputTokenLimit: 10 })
    return query.has('pageToken') ? Response.json({ models: [one('gemini-b')] }) : Response.json({ models: [one('gemini-a')], nextPageToken: 'p2' })
  }
  return query.has('after') ? Response.json({ data: [{ id: 'two' }] }) : Response.json({ data: [{ id: 'one' }], has_more: true, last_id: 'one' })
}

describe('the models of the dashboard', () => {
  eachStore('all three kinds are listed with the stored key, following pages', async (env) => {
    const r = await chatRig(env, [WORK, GEMINI, LOCAL])
    await until(async () => (await r.panel()).connections.every((c) => c.models.length > 0))
    r.models.lists.answer = lists
    r.clock.advance(SIX_HOURS)
    await until(async () => (await r.panel()).connections.every((c) => c.models.length === 2))
    expect((await r.panel()).connections).toEqual([
      {
        id: WORK.id,
        label: 'Work',
        kind: 'anthropic',
        models: [
          { id: 'claude-a', label: 'A', context: 200000 },
          { id: 'claude-b', label: 'claude-b' },
        ],
      },
      {
        id: GEMINI.id,
        label: 'G',
        kind: 'gemini',
        models: [
          { id: 'gemini-a', label: 'gemini-a', context: 10 },
          { id: 'gemini-b', label: 'gemini-b', context: 10 },
        ],
      },
      {
        id: LOCAL.id,
        label: 'Local',
        kind: 'openai',
        models: [
          { id: 'one', label: 'one', context: 1000 },
          { id: 'two', label: 'two', context: 1000 },
        ],
      },
    ])
    const anthropic = r.models.listed.find((l) => l.url.includes('anthropic'))
    expect(anthropic?.headers).toMatchObject({ 'x-api-key': KEY, 'anthropic-version': '2023-06-01' })
    expect(r.models.listed.find((l) => l.url.includes('googleapis'))?.headers['x-goog-api-key']).toBe(KEY)
    expect(r.models.listed.find((l) => l.url.includes('example'))?.headers.authorization).toBe(`Bearer ${KEY}`)
    await r.done()
  })

  eachStore('a failed listing keeps the last list and reports the error', async (env) => {
    const r = await chatRig(env, [WORK])
    await until(async () => (await r.panel()).connections[0]?.models.length === 1)
    r.models.lists.answer = () => new Response('', { status: 401 })
    r.clock.advance(SIX_HOURS)
    await until(async () => (await r.panel()).connections[0]?.error !== undefined)
    expect((await r.panel()).connections[0]).toMatchObject({ models: [{ id: 'm' }], error: 'connection_key_rejected' })
    await r.done()
  })

  eachStore('a service that was down is asked again after two minutes, not after six hours', async (env) => {
    const r = await chatRig(env, [WORK, LOCAL])
    await until(async () => (await r.panel()).connections.every((c) => c.models.length === 1))
    r.models.lists.answer = (url) => (url.includes('example') ? new Response('', { status: 503 }) : Response.json({ data: [{ id: 'm' }] }))
    r.clock.advance(SIX_HOURS)
    await until(async () => (await r.panel()).connections[1]?.error === 'connection_unreachable')
    const before = r.models.listed.length
    r.models.lists.answer = lists
    r.clock.advance(TWO_MINUTES)
    await until(async () => (await r.panel()).connections[1]?.error === undefined)
    expect((await r.panel()).connections[1]?.models).toHaveLength(2)
    expect(r.models.listed.slice(before).every((l) => l.url.includes('example'))).toBe(true)
    await r.done()
  })

  eachStore('unreadable keys are reported and tried again', async (env) => {
    const r = await chatRig(env, [WORK])
    await until(async () => (await r.panel()).connections[0]?.models.length === 1)
    const file = join(env.home, CONNECTIONS_DIR, CONNECTION_SECRETS_FILE)
    const kept = await readFile(file, 'utf8')
    await writeFile(file, 'broken')
    r.clock.advance(SIX_HOURS)
    await until(async () => (await r.panel()).connections[0]?.error === 'connection_unreachable')
    await writeFile(file, kept)
    r.clock.advance(TWO_MINUTES)
    await until(async () => (await r.panel()).connections[0]?.error === undefined)
    await r.done()
  })

  eachStore('a new connection is listed at once and a removed one disappears', async (env) => {
    const r = await chatRig(env, [WORK])
    await until(() => r.models.listed.length === 1)
    await saveConnections(r.store.settings, [WORK, LOCAL])
    await createConnectionSecrets(env.home).replace(LOCAL.id, { headers: { 'x-api-key': KEY }, env: {} })
    expect((await r.intent({ type: 'perform', action: { type: 'connection.setCheck', id: LOCAL.id, check: 'auto', on: true } })).ok).toBe(true)
    await until(async () => (await r.panel()).connections.some((c) => c.id === LOCAL.id && c.models.length === 1))
    expect(r.models.listed.map((l) => new URL(l.url).host)).toEqual(['api.anthropic.com', 'api.example.com'])
    expect((await r.intent({ type: 'perform', action: { type: 'connection.remove', id: LOCAL.id, confirm: true } })).ok).toBe(true)
    await until(async () => (await r.panel()).connections.length === 1)
    await r.done()
  })
})
