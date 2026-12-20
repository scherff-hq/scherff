import type { VoiceResult } from '@scherff/client/schemas'
import type { VoiceServer } from './store'

export interface VoiceRelayDeps {
  fetch: typeof fetch
  now: () => number
  connectMs?: number
  totalMs?: number
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (handle: unknown) => void
}

export interface VoiceRelayOptions {
  language: string
  prompt: string
}

export interface VoiceRelayError {
  error: 'all_failed' | 'rejected' | 'none'
  status?: number
}

export interface VoiceRelay {
  transcribe(audio: Blob, name: string, servers: VoiceServer[], opts: VoiceRelayOptions): Promise<VoiceResult | VoiceRelayError>
}

const DEFAULT_BUSY_SECONDS = 60
const SUFFIX = '/audio/transcriptions'

function endpoint(url: string): string {
  const trimmed = url.replace(/\/+$/, '')
  return trimmed.endsWith(SUFFIX) ? trimmed : `${trimmed}/v1${SUFFIX}`
}

function retryAfterMs(header: string | null): number {
  const seconds = header === null ? Number.NaN : Number(header)
  return (Number.isFinite(seconds) && seconds >= 0 ? seconds : DEFAULT_BUSY_SECONDS) * 1000
}

type Attempt = { kind: 'ok'; text: string } | { kind: 'rejected'; status: number } | { kind: 'busy'; waitMs: number } | { kind: 'failed' }

export function createVoiceRelay(deps: VoiceRelayDeps): VoiceRelay {
  const connectMs = deps.connectMs ?? 2000
  const totalMs = deps.totalMs ?? 60000
  const setTimer = deps.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms))
  const clearTimer =
    deps.clearTimeout ??
    ((handle) => {
      globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>)
    })
  const busyUntil = new Map<string, number>()

  async function attempt(audio: Blob, name: string, server: VoiceServer, opts: VoiceRelayOptions): Promise<Attempt> {
    const controller = new AbortController()
    const abort = () => {
      controller.abort()
    }
    const connectTimer = setTimer(abort, connectMs)
    const totalTimer = setTimer(abort, totalMs)
    try {
      const form = new FormData()
      form.append('file', audio, name)
      form.append('model', 'whisper-1')
      if (opts.language !== 'auto') form.append('language', opts.language)
      if (opts.prompt !== '') form.append('prompt', opts.prompt)
      form.append('response_format', 'json')
      const headers: Record<string, string> = {}
      if (server.apiKey) headers.Authorization = `Bearer ${server.apiKey}`
      const res = await deps.fetch(endpoint(server.url), { method: 'POST', body: form, headers, signal: controller.signal })
      clearTimer(connectTimer)
      if (res.status === 503) return { kind: 'busy', waitMs: retryAfterMs(res.headers.get('retry-after')) }
      if (res.status >= 400 && res.status < 500) return { kind: 'rejected', status: res.status }
      if (!res.ok) return { kind: 'failed' }
      const body = (await res.json()) as { text?: unknown }
      return typeof body.text === 'string' ? { kind: 'ok', text: body.text } : { kind: 'failed' }
    } catch {
      return { kind: 'failed' }
    } finally {
      clearTimer(connectTimer)
      clearTimer(totalTimer)
    }
  }

  return {
    async transcribe(audio, name, servers, opts) {
      if (servers.length === 0) return { error: 'none' }
      const started = deps.now()
      for (const [index, server] of servers.entries()) {
        const until = busyUntil.get(server.id)
        if (until !== undefined && deps.now() < until) continue
        const result = await attempt(audio, name, server, opts)
        if (result.kind === 'ok') {
          busyUntil.delete(server.id)
          return { text: result.text, server: server.label, fallback: index > 0, ms: deps.now() - started }
        }
        if (result.kind === 'rejected') return { error: 'rejected', status: result.status }
        if (result.kind === 'busy') busyUntil.set(server.id, deps.now() + result.waitMs)
      }
      return { error: 'all_failed' }
    },
  }
}
