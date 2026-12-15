import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { issuePairLink } from '../src/server/auth/pair-routes'
import { ORIGIN, openSocket, settle, startSite } from './api-support'
import type { Client, Site } from './api-support'
import { signedIn } from './support'
import { fakeCore } from '@scherff/sdk/testing'
import type { AdapterTuning } from '../src/index'

export interface Paired {
  token: string
  id: string
  bearer: Record<string, string>
}

export const sites: Site[] = []

export async function upSite(extra: Record<string, unknown> = {}, tuning: AdapterTuning = {}) {
  const core = fakeCore()
  const site = await startSite(core, extra, tuning)
  sites.push(site)
  await settle(core)
  const dataDir = core.rigged.dataDir
  return { core, site, dataDir, cookie: await signedIn(site.base, core.rigged) }
}

export type Up = Awaited<ReturnType<typeof upSite>>

export function codeOf(link: string): string {
  return link.split('#c=')[1] ?? ''
}

export function newCode(up: Up, now = Date.now()): string {
  return codeOf(issuePairLink(up.dataDir, ORIGIN, '/', now).link)
}

export function postPair(up: Up, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${up.site.base}/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

export function pairBody(code: string, name = 'Phone'): Record<string, string> {
  return { code, name, platform: 'android', appVersion: '1.0.0' }
}

export async function pairDevice(up: Up, name = 'Phone'): Promise<Paired> {
  const response = await postPair(up, pairBody(newCode(up), name))
  if (response.status !== 200) throw new Error(`pair failed ${String(response.status)}`)
  const body = (await response.json()) as { token: string; device: { id: string } }
  return { token: body.token, id: body.device.id, bearer: { authorization: `Bearer ${body.token}` } }
}

export function call(up: Up, path: string, auth: { cookie?: string; bearer?: Record<string, string> }, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = { ...auth.bearer }
  if (auth.cookie !== undefined) headers.cookie = auth.cookie
  const write = init.method === 'POST'
  if (write) {
    headers['content-type'] = 'application/json'
    if (auth.cookie !== undefined) headers.origin = ORIGIN
  }
  return fetch(`${up.site.base}${path}`, {
    ...(write ? { body: '{}' } : {}),
    ...init,
    headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
  })
}

export async function openDeviceSocket(up: Up, paired: Paired, headers: Record<string, string> = {}, query = ''): Promise<Client> {
  const url = `${up.site.base.replace('http', 'ws')}/ws${query}`
  const ws = new WebSocket(url, { headers: { ...paired.bearer, ...headers } } as never)
  const frames: unknown[] = []
  ws.onmessage = (m) => {
    frames.push(JSON.parse(String(m.data)))
  }
  const closed = new Promise<number>((resolve) => {
    ws.onclose = (e) => {
      resolve(e.code)
    }
  })
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => {
      resolve()
    }
    ws.onerror = () => {
      reject(new Error('socket failed'))
    }
  })
  const waitFor = async (count: number): Promise<void> => {
    for (let i = 0; i < 400 && frames.length < count; i++) await Bun.sleep(5)
  }
  return { ws, frames, closed, waitFor }
}

export { openSocket }

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? filesUnder(path) : [path]
  })
}

export async function everythingStored(up: Up): Promise<string> {
  const kv = JSON.stringify(await up.core.rigged.ctx.kv.list(''))
  const files = filesUnder(up.dataDir).map((path) => readFileSync(path, 'utf8'))
  return [kv, ...files, JSON.stringify(up.core.rigged.logged)].join('\n')
}
