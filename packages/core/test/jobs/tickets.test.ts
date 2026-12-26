import { expect } from 'bun:test'
import { eachStore } from '../support/stores'
import { accepted, ask, cards, open, pass, post } from './remote-support'
import { MINUTE, codes, ready, report } from './support'

const HOUR = 60 * MINUTE

eachStore('opening a ticket returns an id and a token of which only the hash is stored', async (env) => {
  const r = await ready(env)
  const ticket = await open(r, { total: 5, host: 'ai-box' })
  expect(ticket.id).toMatch(/^[0-9a-f-]{36}$/)
  expect(Buffer.from(ticket.token, 'base64url')).toHaveLength(32)
  const rows = await r.store.kv('job_tickets').list('')
  expect(rows).toHaveLength(1)
  expect(JSON.stringify(rows)).not.toContain(ticket.token)
  expect(await cards(r)).toEqual([])
})

eachStore('a ticket that never reported is dropped after an hour', async (env) => {
  const r = await ready(env)
  const ticket = await open(r)
  await pass(r, HOUR - MINUTE)
  expect(await r.store.kv('job_tickets').list('')).toHaveLength(1)
  await pass(r, 2 * MINUTE)
  expect(await r.store.kv('job_tickets').list('')).toEqual([])
  expect(await post(r, ticket)).toBe(404)
  expect(await codes(r)).toEqual([])
})

eachStore('list returns only the hub-watched jobs of the asking machine', async (env) => {
  const r = await ready(env)
  await r.up('srv', {})
  const mine = await open(r)
  const theirs = await open(r, {}, 'srv')
  await accepted(r, mine, { done: 2 })
  await accepted(r, theirs)
  await report(r, { id: 'watched' })
  const reply = await ask(r, { kind: 'list' })
  expect(reply.ok && reply.data.kind === 'list' && reply.data.jobs.map((j) => [j.id, j.done])).toEqual([[mine.id, 2]])
})

eachStore('stopping ends the card silently and later reports are refused', async (env) => {
  const r = await ready(env)
  const ticket = await open(r)
  await accepted(r, ticket, { done: 1 })
  const reply = await ask(r, { kind: 'stop', id: ticket.id })
  expect(reply).toMatchObject({ ok: true, data: { kind: 'stopped', job: { id: ticket.id, state: 'stopped', done: 1 } } })
  expect((await cards(r))[0]?.state).toBe('stopped')
  expect(await post(r, ticket, { done: 2 })).toBe(410)
  expect(await post(r, ticket, { done: 2, exit: 0 })).toBe(410)
  expect(await codes(r)).toEqual([])
  expect(await ask(r, { kind: 'stop', id: ticket.id })).toMatchObject({ ok: false, error: { code: 'job_ended' } })
})

eachStore('stopping a ticket before its first report drops it without a card', async (env) => {
  const r = await ready(env)
  const ticket = await open(r)
  expect(await ask(r, { kind: 'stop', id: ticket.id })).toMatchObject({ ok: true, data: { kind: 'stopped', job: { state: 'stopped' } } })
  expect(await cards(r)).toEqual([])
  expect(await post(r, ticket)).toBe(404)
})

eachStore("another machine's job id is unknown to stop", async (env) => {
  const r = await ready(env)
  await r.up('srv', {})
  const ticket = await open(r)
  expect(await ask(r, { kind: 'stop', id: ticket.id }, 'srv')).toMatchObject({ ok: false, error: { code: 'job_unknown' } })
  await accepted(r, ticket)
  expect(await ask(r, { kind: 'stop', id: ticket.id }, 'srv')).toMatchObject({ ok: false, error: { code: 'job_unknown' } })
  expect((await cards(r))[0]?.state).toBe('running')
})

eachStore('a start that was refused leaves no card', async (env) => {
  const r = await ready(env)
  const ticket = await open(r)
  await accepted(r, ticket)
  expect(await ask(r, { kind: 'stop', id: ticket.id, discard: true })).toMatchObject({ ok: true, data: { kind: 'stopped' } })
  expect(await cards(r)).toEqual([])
  expect(await post(r, ticket)).toBe(404)
  expect(await codes(r)).toEqual([])
})
