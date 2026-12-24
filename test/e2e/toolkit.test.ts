import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import type { Action } from '@scherff/sdk'
import { until } from '../../packages/core/test/support/helpers'
import { eachStore } from '../../packages/core/test/support/stores'
import { hello, rawSocket } from '../../packages/core/test/support/ws'
import { cleanupDirs, shortDir } from '../../packages/agent/test/support/sessions'
import { fakeClaude } from '../../packages/agent/test/support/toolkit'
import { world } from './support'

const SECRET = 'Bearer upstream-secret-value'

interface UpstreamCall {
  headers: Record<string, string>
  body: string
}

function fakeUpstream(): { url: string; relayed(): UpstreamCall[]; stop(): void } {
  const calls: UpstreamCall[] = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const body = await req.text()
      calls.push({ headers: Object.fromEntries(req.headers), body })
      const message = JSON.parse(body) as { id: number }
      return Response.json({ jsonrpc: '2.0', id: message.id, result: { tools: ['list_instances'] } })
    },
  })
  return {
    url: `http://127.0.0.1:${String(server.port)}/mcp`,
    relayed: () => calls.filter((call) => call.body.includes('tools/list')),
    stop: () => {
      void server.stop(true)
    },
  }
}

function freePort(): number {
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') })
  const { port } = probe
  void probe.stop(true)
  if (port === undefined) throw new Error('no free port')
  return port
}

const json = (file: string): Record<string, Record<string, Record<string, unknown>>> => JSON.parse(readFileSync(file, 'utf8')) as never

function expectProviderFiles(home: string, port: number, agentHome: string): string {
  const files = {
    gemini: join(home, '.gemini', 'settings.json'),
    antigravity: join(home, '.gemini', 'config', 'mcp_config.json'),
    codex: join(home, '.codex', 'config.toml'),
    claude: join(home, '.claude.json'),
  }
  const base = `http://127.0.0.1:${String(port)}/agent/mcp/dpb`
  const gemini = json(files.gemini).mcpServers?.dpb
  expect(gemini?.httpUrl).toBe(base)
  expect(json(files.antigravity).mcpServers?.dpb?.serverUrl).toBe(base)
  expect(json(files.claude).mcpServers?.dpb?.url).toBe(base)
  expect(readFileSync(files.codex, 'utf8')).toContain(`url = "${base}"`)
  const token = (gemini?.headers as { Authorization: string }).Authorization
  expect(token).toMatch(/^Bearer .{16,}/)
  for (const file of [files.gemini, files.antigravity, files.codex]) {
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readFileSync(file, 'utf8')).not.toContain('upstream-secret-value')
  }
  const credential = join(agentHome, 'toolkit', 'credential')
  expect(statSync(credential).mode & 0o777).toBe(0o600)
  expect(readFileSync(credential, 'utf8').trim()).toBe(token.slice('Bearer '.length))
  return token
}

eachStore('a remote entry with a header secret reaches every provider file as a proxy address and the proxy swaps in the secret', async (env) => {
  const upstream = fakeUpstream()
  const port = freePort()
  const w = await world(env, { config: { port, publicOrigin: `http://127.0.0.1:${String(port)}` }, allowLoopbackHttp: true })
  try {
    const root = shortDir()
    const home = join(root, 'home')
    for (const dir of ['.claude', '.codex', '.gemini']) mkdirSync(join(home, dir), { recursive: true })
    const claude = fakeClaude(home)
    const rig = await w.agent('MacBook', { root, exec: (fake) => (cmd, options) => (cmd[1] === 'mcp' ? claude.exec(cmd, options) : fake(cmd)) })
    const old = await w.machine('Old')
    const socket = rawSocket(`ws://127.0.0.1:${String(port)}/agent`, old.token)
    await until(() => socket.open)
    socket.ws.send(JSON.stringify(hello(old.id)))
    await until(async () => ((await w.adapter.ctx?.dashboard())?.machines ?? []).some((machine) => machine.id === old.id && machine.online))

    const save: Action = {
      type: 'toolkit.save',
      entry: { id: 'dpb', name: 'dpb', kind: 'remote', upstreamUrl: upstream.url, auth: 'header', headerNames: ['Authorization'] },
    }
    expect(await w.act(save)).toEqual({ ok: true })
    expect(await w.act({ type: 'toolkit.setSecret', id: 'dpb', field: 'header', name: 'Authorization', value: SECRET })).toEqual({ ok: true })

    const written = ['.gemini/settings.json', '.gemini/config/mcp_config.json', '.codex/config.toml', '.claude.json'].map((file) => join(home, file))
    await until(() => written.every((file) => Bun.file(file).size > 0))
    const token = expectProviderFiles(home, port, rig.home)
    const base = `http://127.0.0.1:${String(port)}/agent/mcp/dpb`
    const message = { jsonrpc: '2.0', id: 7, method: 'tools/list' }
    const res = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: token },
      body: JSON.stringify(message),
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ jsonrpc: '2.0', id: 7, result: { tools: ['list_instances'] } })
    const access = readFileSync(join(env.home, 'hub.log'), 'utf8')
      .split('\n')
      .filter((line) => line.includes('mcp POST dpb'))
    expect(access.length).toBeGreaterThan(0)
    expect(access.every((line) => line.split(' ')[1] === 'mcp')).toBe(true)
    expect(upstream.relayed()).toHaveLength(1)
    expect(upstream.relayed()[0]?.headers.authorization).toBe(SECRET)
    expect(JSON.parse(upstream.relayed()[0]?.body ?? '{}')).toEqual(message)

    const denied = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer wrong' },
      body: JSON.stringify(message),
    })
    expect(denied.status).toBe(401)
    expect(upstream.relayed()).toHaveLength(1)

    expect(socket.messages.some((raw) => (JSON.parse(raw) as { type: string }).type === 'toolkitSettings')).toBe(false)
    socket.ws.close()
  } finally {
    upstream.stop()
    await w.stop()
    cleanupDirs()
  }
})
