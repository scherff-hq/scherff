import { join } from 'node:path'
import type { SessionInfo } from '@scherff/protocol'
import { HOOK_TOKEN_HEADER, SessionTable, localEndpoint, startLocalApi, type LocalApiEvents, type LocalEndpoint } from '../../src/index'
import { cleanupDirs, shortDir, tempDir, tempState } from './sessions'

export async function waitFor(fn: () => boolean): Promise<void> {
  for (let i = 0; i < 1000 && !fn(); i++) await Bun.sleep(10)
  if (!fn()) throw new Error('condition not reached')
}

export const HOOK_TOKEN = 'test-hook-token'

const stops: (() => void)[] = []

export function stopApis(): void {
  while (stops.length > 0) stops.pop()?.()
  cleanupDirs()
}

export function baseEvents(over: Partial<LocalApiEvents> = {}): LocalApiEvents {
  return {
    onHook: () => Promise.resolve(undefined),
    onPermissionRequest: () => undefined,
    onBridgeChange: () => undefined,
    onSync: () => Promise.resolve({}),
    ...over,
  }
}

export async function setupApi(over: Partial<LocalApiEvents> = {}) {
  const dir = shortDir()
  const table = new SessionTable({ state: tempState(), projectsDir: join(tempDir(), 'p') })
  const changes: SessionInfo[] = []
  const permissions: { tag: string; request_id: string }[] = []
  const events = baseEvents({
    onPermissionRequest: (tag, req) => permissions.push({ tag, request_id: req.request_id }),
    onBridgeChange: (s) => changes.push({ ...s }),
    ...over,
  })
  const endpoint = localEndpoint(dir)
  const api = await startLocalApi({ socketPath: endpoint.socketPath, table, events, hookToken: HOOK_TOKEN })
  stops.push(() => {
    api.stop()
  })
  return { endpoint, table, api, changes, permissions, dir }
}

export async function openBridge(endpoint: LocalEndpoint, tag: string, pid?: number, extra: object = {}) {
  const ws = new WebSocket(endpoint.bridgeUrl)
  const received: Record<string, unknown>[] = []
  ws.onmessage = (e) => {
    received.push(JSON.parse(String(e.data)) as Record<string, unknown>)
  }
  await new Promise<void>((ok, fail) => {
    ws.onopen = () => {
      ok()
    }
    ws.onerror = () => {
      fail(new Error('ws error'))
    }
  })
  ws.send(JSON.stringify({ type: 'hello', tag, cwd: '/x/demo', branch: 'main', pid, ...extra }))
  return { ws, received }
}

export const postJson = (endpoint: LocalEndpoint, path: string, body: string | object) =>
  fetch(`http://localhost${path}`, {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    unix: endpoint.socketPath,
    ...(path === '/hook' ? { headers: { [HOOK_TOKEN_HEADER]: HOOK_TOKEN } } : {}),
  })
