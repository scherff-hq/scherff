import { createAdapter } from '../src/index'
import type { AdapterTuning } from '../src/index'
import type { FakeCore } from '@scherff/sdk/testing'

export const ORIGIN = 'http://127.0.0.1'

export interface Site {
  core: FakeCore
  base: string
  adminBase: string
  origin: string
  stop(): Promise<void>
}

export async function startSite(core: FakeCore, extra: Record<string, unknown> = {}, tuning: AdapterTuning = {}): Promise<Site> {
  const adapter = createAdapter({ publicOrigin: ORIGIN, port: 0, otaAdminPort: 0, ...extra }, tuning)
  await adapter.start(core.ctx)
  const entry = core.rigged.logged.find((e) => e.message === 'web adapter listening')
  const base = `http://${String(entry?.data?.hostname)}:${String(entry?.data?.port)}`
  const adminBase = `http://${String(entry?.data?.hostname)}:${String(entry?.data?.adminPort)}`
  return { core, base, adminBase, origin: ORIGIN, stop: () => adapter.stop() }
}

export interface Client {
  ws: WebSocket
  frames: unknown[]
  closed: Promise<number>
  waitFor(count: number): Promise<void>
}

export async function openSocket(site: Site, cookie: string, query = '', origin = ORIGIN): Promise<Client> {
  const url = `${site.base.replace('http', 'ws')}/ws${query}`
  const ws = new WebSocket(url, { headers: { cookie, origin } } as never)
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
    for (let i = 0; i < 200 && frames.length < count; i++) await Bun.sleep(5)
  }
  return { ws, frames, closed, waitFor }
}

export async function settle(core: FakeCore): Promise<void> {
  for (let i = 0; i < 20 && core.subscribers.size === 0; i++) await Bun.sleep(5)
}
