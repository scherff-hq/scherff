import type { Fetcher } from './fetch'
import type { WebKey } from '@scherff/client'

export type PairOutcome =
  | { kind: 'paired'; token: string }
  | { kind: 'invalid_code' }
  | { kind: 'too_many'; retryAfter: number }
  | { kind: 'network' }
  | { kind: 'certificate' }
  | { kind: 'server' }

export interface PairInput {
  origin: string
  code: string
  name: string
  appVersion: string
}

const DEVICE_PLATFORM = 'desktop'

const TOKEN_LENGTH = 43
const RETRY_AFTER_DEFAULT = 60
const CERTIFICATE_FAILURE = /ssl|certificate|trust anchor|handshake/i

async function bodyOf(response: Response): Promise<Record<string, unknown>> {
  const body: unknown = await response.json().catch(() => undefined)
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
}

async function outcomeOf(response: Response): Promise<PairOutcome> {
  const body = await bodyOf(response)
  if (response.status === 200) {
    return typeof body.token === 'string' && body.token.length === TOKEN_LENGTH ? { kind: 'paired', token: body.token } : { kind: 'server' }
  }
  if (response.status === 429) {
    const seconds = Number(response.headers.get('retry-after'))
    return { kind: 'too_many', retryAfter: Number.isInteger(seconds) && seconds > 0 ? seconds : RETRY_AFTER_DEFAULT }
  }
  return response.status === 401 && body.code === 'pair_invalid' ? { kind: 'invalid_code' } : { kind: 'server' }
}

export async function pairWithHub(fetcher: Fetcher, input: PairInput): Promise<PairOutcome> {
  let response: Response
  try {
    response = await fetcher(`${input.origin}/pair`, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: input.code, name: input.name, platform: DEVICE_PLATFORM, appVersion: input.appVersion }),
    })
  } catch (error) {
    return { kind: CERTIFICATE_FAILURE.test(error instanceof Error ? error.message : '') ? 'certificate' : 'network' }
  }
  return outcomeOf(response)
}

export function failureText(outcome: Exclude<PairOutcome, { kind: 'paired' }>): { key: WebKey; params?: Record<string, number> } {
  switch (outcome.kind) {
    case 'invalid_code':
      return { key: 'app.err_code' }
    case 'too_many':
      return { key: 'app.err_many', params: { seconds: outcome.retryAfter } }
    case 'network':
      return { key: 'app.err_network' }
    case 'certificate':
      return { key: 'app.err_cert' }
    case 'server':
      return { key: 'app.err_server' }
  }
}
