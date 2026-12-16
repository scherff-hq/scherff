import { syncApiReplySchema, SYNC_REQUEST_TIMEOUT_MS, type SyncApiReply, type SyncApiRequest } from '@scherff/protocol'
import { localEndpoint } from '../local/endpoint'
import type { PromptIo } from './account-pick'
import { syncOnStart } from './sync'

export interface SyncClientIo extends PromptIo {
  interrupt: (handler: () => void) => () => void
}

const REQUEST_SLACK_MS = 5000

async function postSync(socketPath: string, body: SyncApiRequest, abort: AbortSignal): Promise<SyncApiReply | undefined> {
  try {
    const deadline = AbortSignal.timeout(SYNC_REQUEST_TIMEOUT_MS + REQUEST_SLACK_MS)
    const signal = body.cancel === true ? deadline : AbortSignal.any([abort, deadline])
    const res = await fetch('http://localhost/sync', { method: 'POST', body: JSON.stringify(body), unix: socketPath, signal })
    const reply = syncApiReplySchema.safeParse(await res.json())
    return reply.success ? reply.data : undefined
  } catch {
    return undefined
  }
}

export async function syncFromAgent(home: string, cwd: string, io: SyncClientIo): Promise<void> {
  const socketPath = localEndpoint(home).socketPath
  const abort = new AbortController()
  let cancel: () => void = () => undefined
  const cancelled = new Promise<void>((resolve) => {
    cancel = resolve
  })
  const release = io.interrupt(() => {
    abort.abort()
    cancel()
  })
  try {
    await syncOnStart(cwd, { write: io.write, readLine: io.readLine, cancelled, post: (body) => postSync(socketPath, body, abort.signal) })
  } finally {
    release()
  }
}

export async function askTrust(home: string, cwd: string, signal: AbortSignal): Promise<boolean | undefined> {
  try {
    const res = await fetch('http://localhost/trust', {
      method: 'POST',
      body: JSON.stringify({ cwd }),
      unix: localEndpoint(home).socketPath,
      signal,
      timeout: false,
    })
    const body = (await res.json()) as { trust?: unknown }
    return typeof body.trust === 'boolean' ? body.trust : undefined
  } catch {
    return undefined
  }
}
