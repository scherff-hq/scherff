import { afterEach, describe, expect, test } from 'bun:test'
import type { ToolkitRemote } from '@scherff/protocol'
import { probeServer } from '../../src/toolkit/probe'
import { controlRig } from '../control/support'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { fakeMcp } from './fake-mcp'
import type { FakeMcp } from './fake-mcp'
import { remote } from './support'

const AUTH = { Authorization: 'Bearer right-key-value' }
const servers: FakeMcp[] = []

function server(over: Parameters<typeof fakeMcp>[0] = {}): FakeMcp {
  const made = fakeMcp({ key: AUTH.Authorization, ...over })
  servers.push(made)
  return made
}

afterEach(() => {
  for (const made of servers.splice(0)) made.stop()
})

describe('asking a server', () => {
  test('counts the tools of every page and ends its session', async () => {
    const made = server({ pages: [['a', 'b'], ['c']] })
    expect(await probeServer(made.url, AUTH)).toEqual({ state: 'ok', tools: 3 })
    expect(made.methods).toContain('DELETE')
  })

  test('a server without tools still works', async () => {
    expect(await probeServer(server({ pages: undefined }).url, AUTH)).toEqual({ state: 'ok', tools: 0 })
  })

  test('a refused key is told apart, with a hint when the word before the key is missing', async () => {
    const { url } = server()
    expect(await probeServer(url, { Authorization: 'Bearer wrong' })).toEqual({ state: 'refused' })
    expect(await probeServer(url, { Authorization: 'right-key-value' })).toEqual({ state: 'refused', hint: 'bearer' })
    expect(await probeServer(url, { 'X-Key': 'right-key-value' })).toEqual({ state: 'refused' })
  })

  test('an address that is not an MCP server names its answer', async () => {
    expect(await probeServer(server({ status: 404 }).url, AUTH)).toEqual({ state: 'wrong', status: 404 })
    expect(await probeServer(server({ status: 302 }).url, AUTH)).toEqual({ state: 'wrong', status: 302 })
    expect(await probeServer(server({ page: true }).url, AUTH)).toEqual({ state: 'wrong' })
  })

  test('a server that is down, answers with a server error or never answers is unreachable', async () => {
    const made = server()
    made.stop()
    expect(await probeServer(made.url, AUTH)).toEqual({ state: 'unreachable' })
    expect(await probeServer(server({ status: 502 }).url, AUTH)).toEqual({ state: 'unreachable', status: 502 })
    expect(await probeServer(server({ hang: true }).url, AUTH, { timeoutMs: 50 })).toEqual({ state: 'unreachable' })
  })
})

describe('the toolkit panel', () => {
  const setKey = (value: string) => ({ type: 'toolkit.setSecret', id: 'dpb', field: 'header', name: 'Authorization', value }) as const

  eachStore('saving a value checks the server by itself and the result follows the value', async (env) => {
    const entry: ToolkitRemote = remote({ upstreamUrl: server().url })
    const r = await controlRig(env, { toolkitFetch: fetch })
    const check = async () => (await r.control.toolkit.panel()).entries[0]?.check
    const reach = (state: string) => until(async () => (await check())?.state === state)
    await r.act({ type: 'toolkit.save', entry })
    expect(await check()).toBeUndefined()
    await r.act(setKey('right-key-value'))
    await reach('refused')
    expect(await check()).toMatchObject({ hint: 'bearer', at: env.clock.now() })
    await r.act(setKey(AUTH.Authorization))
    await reach('ok')
    expect(await check()).toMatchObject({ tools: 1 })
    await r.act(setKey(''))
    expect(await check()).toBeUndefined()
  })

  eachStore('a check can be asked for again and an unknown entry is refused', async (env) => {
    const made = server()
    const r = await controlRig(env, { toolkitFetch: fetch })
    const state = async () => (await r.control.toolkit.panel()).entries[0]?.check?.state
    await r.act({ type: 'toolkit.save', entry: remote({ upstreamUrl: made.url }) })
    await r.act(setKey(AUTH.Authorization))
    await until(async () => (await state()) === 'ok')
    made.stop()
    expect(await r.act({ type: 'toolkit.check', id: 'dpb' })).toEqual({ ok: true })
    await until(async () => (await state()) === 'unreachable')
    expect(await r.act({ type: 'toolkit.check', id: 'ghost' })).toEqual({ ok: false, code: 'toolkit_unknown' })
  })

  eachStore('an answer to an older value does not replace the newer one', async (env) => {
    const made = server()
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let first = true
    const slowFirst = (async (...args: Parameters<typeof fetch>) => {
      const wait = first
      first = false
      if (wait) await held
      return fetch(...args)
    }) as typeof fetch
    const r = await controlRig(env, { toolkitFetch: slowFirst })
    const state = async () => (await r.control.toolkit.panel()).entries[0]?.check?.state
    await r.act({ type: 'toolkit.save', entry: remote({ upstreamUrl: made.url }) })
    await r.act(setKey('Bearer wrong'))
    await r.act(setKey(AUTH.Authorization))
    await until(async () => (await state()) === 'ok')
    const before = made.methods.length
    release()
    await until(() => made.methods.length > before)
    await Bun.sleep(20)
    expect(await state()).toBe('ok')
  })
})
