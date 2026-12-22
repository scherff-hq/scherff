import { expect } from 'bun:test'
import { loadConnections } from '../../src/index'
import type { Account } from '@scherff/protocol'
import { ACCOUNTS } from './support'
import type { ControlRig } from './support'

export const KEY = 'sk-ant-test-0000000000000000'
export const config = { agent: { path: '/agent', url: 'wss://hub.example/agent' } }
export const save = (label = 'Work key', key = KEY) => ({ type: 'connection.save' as const, kind: 'anthropic' as const, label, key })
export const LOCAL = 'http://127.0.0.1:11434/v1'
export const MODELS = [
  { id: 'm1', label: 'Model one' },
  { id: 'm2', label: 'Model two' },
]
const API: Account = { id: 'api1', isDefault: false, label: 'Work key', api: { kind: 'anthropic', models: MODELS } }
export const ACCOUNTS_WITH_API: Account[] = [...ACCOUNTS, API]

export const start = (over: Record<string, unknown> = {}) => ({ type: 'session.start' as const, machineId: 'mac', cwd: '/w/demo', ...over })

export interface Call {
  url: string
  init: RequestInit
}

export function fakeModels(answer: (url: string) => Response | Promise<Response> = () => new Response('{}', { status: 200 })): {
  fetch: typeof fetch
  calls: Call[]
} {
  const calls: Call[] = []
  const fn = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : input.toString()
    calls.push({ url, init: init ?? {} })
    return Promise.resolve(answer(url))
  }
  return { fetch: fn as unknown as typeof fetch, calls }
}

export interface Sent {
  list: unknown[]
  proxyBase: string
  credential?: string
  connections?: { id: string; kind: string; label: string; context?: number }[]
}

export const sentOf = (r: ControlRig, machineId: string): Sent[] =>
  (r.agents[machineId]?.received ?? []).flatMap((m) => ((m as { type: string }).type === 'toolkitSettings' ? [(m as { settings: Sent }).settings] : []))

export const HUB = { toolkit: true as const, hubConnections: true as const }

export async function everythingStored(r: ControlRig): Promise<string> {
  const messages = await r.control_()
  const events = await r.store.events.after(0, 100_000)
  const conversations = await r.store.conversations.list()
  const settings = await r.store.settings.get('connections')
  return JSON.stringify({ messages, events, conversations, settings, logged: r.logged.map(String), sent: r.agents.mac?.received })
}

export const stored = async (r: ControlRig) => (await loadConnections(r.store.settings)) ?? []

export async function saved(r: ControlRig, label = 'Work key'): Promise<string> {
  expect(await r.act(save(label))).toEqual({ ok: true })
  return (await stored(r)).find((c) => c.label === label)?.id ?? ''
}
