import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { listAccounts, readApiKey } from '../src/accounts/accounts'
import { ConnectionService } from '../src/connections/connection-service'
import { ModelMonitor } from '../src/connections/model-monitor'
import type { AccountEntry } from '../src/index'
import { accountRoots } from './support/accounts'
import { cleanupDirs } from './support/sessions'
import { TOKEN } from './support/toolkit'

afterEach(cleanupDirs)

const BASE = 'https://hub.example/agent/model'
const GEMINI = { id: 'aaaa0001', kind: 'gemini' as const, label: 'Cloud Gemini' }
const OPENAI = { id: 'aaaa0002', kind: 'openai' as const, label: 'Local Qwen', context: 8192 }
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

function rig() {
  const roots = accountRoots([])
  const calls: { url: string; headers: Record<string, string> }[] = []
  const fetchFn = ((url: string, init?: RequestInit) => {
    calls.push({ url, headers: init?.headers as Record<string, string> })
    if (url.includes('/v1beta/')) return Promise.resolve(json({ models: [{ name: 'models/gemini-pro', supportedGenerationMethods: ['generateContent'] }] }))
    return Promise.resolve(json({ data: [{ id: 'qwen3' }] }))
  }) as unknown as typeof fetch
  const models = new ModelMonitor({ accounts: () => listAccounts({ scherffHome: roots.scherffHome }), fetch: fetchFn })
  const errors: unknown[] = []
  const service = new ConnectionService({
    scherffHome: roots.scherffHome,
    home: roots.home,
    hubUrl: 'wss://hub.example/agent',
    models,
    inUse: () => false,
    settled: () => true,
    onChanged: () => undefined,
    onError: (e) => {
      errors.push(e)
    },
  })
  const entries = () => (JSON.parse(readFileSync(join(roots.scherffHome, 'agent.json'), 'utf8')) as { accounts: AccountEntry[] }).accounts
  const dir = (id: string) => join(roots.scherffHome, 'accounts', id)
  const folders = () => (existsSync(join(roots.scherffHome, 'accounts')) ? readdirSync(join(roots.scherffHome, 'accounts')).sort() : [])
  const sync = (connections: Parameters<ConnectionService['sync']>[0]['connections']) => {
    service.sync({ connections, credential: TOKEN })
  }
  return { ...roots, calls, models, errors, entries, dir, folders, sync }
}

describe('gemini and openai connections on the agent', () => {
  test('are ordinary Claude account folders that hold the machine key', () => {
    const r = rig()
    r.sync([GEMINI, OPENAI])
    expect(r.errors).toEqual([])
    expect(r.entries()).toEqual([
      { id: GEMINI.id, label: GEMINI.label, api: { kind: 'gemini', hub: { base: BASE } } },
      { id: OPENAI.id, label: OPENAI.label, api: { kind: 'openai', hub: { base: BASE }, context: 8192 } },
    ])
    expect(r.folders()).toEqual([GEMINI.id, OPENAI.id])
    expect(readApiKey(r.dir(GEMINI.id))).toBe(TOKEN)
    expect(readApiKey(r.dir(OPENAI.id))).toBe(TOKEN)
  })

  test('are listed as accounts with their kind and context', () => {
    const r = rig()
    r.sync([GEMINI, OPENAI])
    expect(listAccounts({ scherffHome: r.scherffHome }).slice(1)).toEqual([
      { id: GEMINI.id, dir: r.dir(GEMINI.id), isDefault: false, label: GEMINI.label, api: { kind: 'gemini', hub: { base: BASE } } },
      { id: OPENAI.id, dir: r.dir(OPENAI.id), isDefault: false, label: OPENAI.label, api: { kind: 'openai', hub: { base: BASE }, context: 8192 } },
    ])
  })

  test('models are asked from the hub address of the connection with the key in the folder', async () => {
    const r = rig()
    r.sync([GEMINI, OPENAI])
    await r.models.refresh(true)
    expect(r.calls).toContainEqual({ url: `${BASE}/${GEMINI.id}/v1beta/models?pageSize=1000`, headers: { 'x-goog-api-key': TOKEN } })
    expect(r.calls).toContainEqual({ url: `${BASE}/${OPENAI.id}/v1/models`, headers: { Authorization: `Bearer ${TOKEN}` } })
    expect(r.models.get(GEMINI.id)).toEqual({ kind: 'gemini', hub: true, models: [{ id: 'gemini-pro', label: 'gemini-pro' }] })
    expect(r.models.get(OPENAI.id).models).toEqual([{ id: 'qwen3', label: 'qwen3', context: 8192 }])
  })

  test('a changed context is written again and listed models follow it', async () => {
    const r = rig()
    r.sync([OPENAI])
    await r.models.refresh()
    r.sync([{ ...OPENAI, context: 196_608 }])
    expect(r.entries()).toEqual([{ id: OPENAI.id, label: OPENAI.label, api: { kind: 'openai', hub: { base: BASE }, context: 196_608 } }])
    await r.models.refresh(true)
    expect(r.models.get(OPENAI.id).models).toEqual([{ id: 'qwen3', label: 'qwen3', context: 196_608 }])
  })

  test('removing them deletes the folders', () => {
    const r = rig()
    r.sync([GEMINI, OPENAI])
    r.sync([])
    expect(r.entries()).toEqual([])
    expect(r.folders()).toEqual([])
    expect(r.errors).toEqual([])
  })
})
