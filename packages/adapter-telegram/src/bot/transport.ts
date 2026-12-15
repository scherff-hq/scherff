import { z } from 'zod'
import { TelegramError, maskToken } from './errors'
import type { TelegramErrorKind } from './errors'

type Payload = Record<string, unknown> | FormData

export interface TransportConfig {
  token: string
  apiBase: string
  sleep?: (ms: number) => Promise<void>
  downloadTimeoutMs?: number
}

export interface Transport {
  call(method: string, payload: Payload, signal?: AbortSignal): Promise<unknown>
  parsed<T>(method: string, payload: Payload, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T>
  swallowing(kind: TelegramErrorKind, method: string, payload: Payload): Promise<void>
  download(filePath: string): Promise<Uint8Array>
}

const envelopeSchema = z.union([
  z.object({ ok: z.literal(true), result: z.unknown() }),
  z.object({
    ok: z.literal(false),
    error_code: z.number(),
    description: z.string(),
    parameters: z.object({ retry_after: z.number().optional() }).optional(),
  }),
])

const DOWNLOAD_TIMEOUT_MS = 60_000

function describeFailure(error: unknown, token: string): string {
  return maskToken(error instanceof Error ? error.message : String(error), token)
}

async function attempt(config: TransportConfig, method: string, payload: Payload, signal: AbortSignal | undefined): Promise<unknown> {
  const base = config.apiBase.replace(/\/+$/, '')
  const fail = (status: number, description: string): TelegramError => new TelegramError({ method, status, description }, config.token)
  const isForm = payload instanceof FormData
  let response: Response
  let text: string
  try {
    response = await fetch(`${base}/bot${config.token}/${method}`, {
      method: 'POST',
      body: isForm ? payload : JSON.stringify(payload),
      ...(isForm ? {} : { headers: { 'content-type': 'application/json' } }),
      ...(signal === undefined ? {} : { signal }),
    })
    text = await response.text()
  } catch (error) {
    throw fail(0, `network error: ${describeFailure(error, config.token)}`)
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw fail(response.status, 'answer was not JSON')
  }
  const envelope = envelopeSchema.safeParse(json)
  if (!envelope.success) throw fail(response.status, 'answer was not a Telegram envelope')
  if (envelope.data.ok) return envelope.data.result
  throw new TelegramError(
    {
      method,
      status: envelope.data.error_code,
      description: envelope.data.description,
      ...(envelope.data.parameters?.retry_after === undefined ? {} : { retryAfter: envelope.data.parameters.retry_after }),
    },
    config.token,
  )
}

export function createTransport(config: TransportConfig): Transport {
  const base = config.apiBase.replace(/\/+$/, '')
  const sleep = config.sleep ?? ((ms: number) => Bun.sleep(ms))
  const fail = (method: string, status: number, description: string): TelegramError => new TelegramError({ method, status, description }, config.token)

  async function call(method: string, payload: Payload, signal?: AbortSignal): Promise<unknown> {
    try {
      return await attempt(config, method, payload, signal)
    } catch (error) {
      if (error instanceof TelegramError && error.kind === 'too_many' && error.retryAfter !== undefined) {
        await sleep(error.retryAfter * 1000)
        return attempt(config, method, payload, signal)
      }
      throw error
    }
  }

  return {
    call,
    async parsed<T>(method: string, payload: Payload, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
      const result = schema.safeParse(await call(method, payload, signal))
      if (result.success) return result.data
      throw fail(method, 200, 'result had an unexpected shape')
    },
    async swallowing(kind, method, payload) {
      try {
        await call(method, payload)
      } catch (error) {
        if (error instanceof TelegramError && error.kind === kind) return
        throw error
      }
    },
    async download(filePath) {
      let response: Response
      try {
        response = await fetch(`${base}/file/bot${config.token}/${filePath}`, { signal: AbortSignal.timeout(config.downloadTimeoutMs ?? DOWNLOAD_TIMEOUT_MS) })
      } catch (error) {
        throw fail('download', 0, `network error: ${describeFailure(error, config.token)}`)
      }
      if (!response.ok) throw fail('download', response.status, `file download failed (${String(response.status)})`)
      return new Uint8Array(await response.arrayBuffer())
    },
  }
}
