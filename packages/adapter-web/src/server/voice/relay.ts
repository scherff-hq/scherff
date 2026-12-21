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

function baseUrl(url: string): string {
  const trimmed = url.replace(/\/+$/, '')
  if (trimmed.endsWith(`/v1${SUFFIX}`)) return trimmed.slice(0, -`/v1${SUFFIX}`.length)
  if (trimmed.endsWith(SUFFIX)) return trimmed.slice(0, -SUFFIX.length)
  return trimmed
}

function endpoint(url: string): string {
  const trimmed = url.replace(/\/+$/, '')
  return trimmed.endsWith(SUFFIX) ? trimmed : `${trimmed}/v1${SUFFIX}`
}

function retryAfterMs(header: string | null): number {
  const seconds = header === null ? Number.NaN : Number(header)
  return (Number.isFinite(seconds) && seconds >= 0 ? seconds : DEFAULT_BUSY_SECONDS) * 1000
}

function transcriptionForm(audio: Blob, name: string, opts: VoiceRelayOptions): FormData {
  const form = new FormData()
  form.append('file', audio, name)
  form.append('model', 'whisper-1')
  if (opts.language !== 'auto') form.append('language', opts.language)
  if (opts.prompt !== '') form.append('prompt', opts.prompt)
  form.append('response_format', 'json')
  return form
}

function authHeaders(server: VoiceServer): Record<string, string> {
  return server.apiKey ? { Authorization: `Bearer ${server.apiKey}` } : {}
}

function timerFns(deps: VoiceRelayDeps) {
  return {
    setTimer: deps.setTimeout ?? ((fn: () => void, ms: number): unknown => globalThis.setTimeout(fn, ms)),
    clearTimer:
      deps.clearTimeout ??
      ((handle: unknown) => {
        globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>)
      }),
  }
}

async function classify(res: Response): Promise<Attempt> {
  if (res.status === 503) return { kind: 'busy', waitMs: retryAfterMs(res.headers.get('retry-after')) }
  if (res.status >= 400 && res.status < 500) return { kind: 'rejected', status: res.status }
  if (!res.ok) return { kind: 'failed' }
  const body = (await res.json()) as { text?: unknown }
  return typeof body.text === 'string' ? { kind: 'ok', text: body.text } : { kind: 'failed' }
}

type Attempt = { kind: 'ok'; text: string } | { kind: 'rejected'; status: number } | { kind: 'busy'; waitMs: number } | { kind: 'failed' }

export function createVoiceRelay(deps: VoiceRelayDeps): VoiceRelay {
  const connectMs = deps.connectMs ?? 2000
  const totalMs = deps.totalMs ?? 60000
  const { setTimer, clearTimer } = timerFns(deps)
  const busyUntil = new Map<string, number>()

  async function reachable(server: VoiceServer): Promise<boolean> {
    const controller = new AbortController()
    const timer = setTimer(() => {
      controller.abort()
    }, connectMs)
    try {
      const res = await deps.fetch(`${baseUrl(server.url)}/health`, { method: 'GET', signal: controller.signal })
      await res.body?.cancel().catch(() => undefined)
      return true
    } catch {
      return false
    } finally {
      clearTimer(timer)
    }
  }

  async function attempt(audio: Blob, name: string, server: VoiceServer, opts: VoiceRelayOptions): Promise<Attempt> {
    if (!(await reachable(server))) return { kind: 'failed' }
    const controller = new AbortController()
    const totalTimer = setTimer(() => {
      controller.abort()
    }, totalMs)
    try {
      const res = await deps.fetch(endpoint(server.url), {
        method: 'POST',
        body: transcriptionForm(audio, name, opts),
        headers: authHeaders(server),
        signal: controller.signal,
      })
      return await classify(res)
    } catch {
      return { kind: 'failed' }
    } finally {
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
