import { rmSync } from 'node:fs'
import { join } from 'node:path'
import type { AdapterKv } from '@scherff/sdk'
import { API_VERSION, pairRequestSchema } from '@scherff/client/schemas'
import type { WebOptions } from '../../options'
import type { DeviceStore } from './devices'
import { jsonError, mediaType, originMatches } from './guard'
import { createOneTime, issueOneTime } from './one-time'
import type { OneTime } from './one-time'
import type { RateLimit } from './rate-limit'
import { clientIp } from './routes'
import type { Peer } from './routes'

const CODES_FILE = 'pair-codes'
const USED_PREFIX = 'pair-used:'
const BODY_LIMIT = 4096

export type PairCodes = OneTime

export function issuePairLink(dataDir: string, publicOrigin: string, basePath = '/', now = Date.now()): { link: string; expiresAt: number } {
  const { token, expires } = issueOneTime(dataDir, CODES_FILE, now)
  return { link: `${publicOrigin}${basePath}pair#c=${token}`, expiresAt: expires }
}

export function dropPairCodes(dataDir: string): void {
  rmSync(join(dataDir, CODES_FILE), { force: true })
}

export function createPairCodes(kv: AdapterKv, dataDir: string, now: () => number = Date.now): PairCodes {
  return createOneTime(kv, dataDir, CODES_FILE, USED_PREFIX, now)
}

export interface PairRoutes {
  submit(request: Request, peer: Peer): Promise<Response>
}

export interface PairDeps {
  options: WebOptions
  devices: DeviceStore
  codes: PairCodes
  limit: RateLimit
}

async function readBody(request: Request): Promise<unknown> {
  if (Number(request.headers.get('content-length') ?? '0') > BODY_LIMIT) return jsonError(413, 'too_large')
  const text = await request.text()
  if (text.length > BODY_LIMIT) return jsonError(413, 'too_large')
  try {
    return JSON.parse(text)
  } catch {
    return jsonError(400, 'bad_request')
  }
}

export function createPairRoutes(deps: PairDeps): PairRoutes {
  const { options, devices } = deps
  return {
    async submit(request, peer) {
      const origin = request.headers.get('origin')
      if (origin !== null && !originMatches(request, options.publicOrigin)) return jsonError(403, 'forbidden')
      const ip = clientIp(request, peer, options.trustProxy)
      const release = deps.limit.attempt(ip)
      if (release === undefined) {
        const response = jsonError(429, 'too_many_attempts')
        response.headers.set('retry-after', String(deps.limit.retryAfterSeconds(ip)))
        return response
      }
      if (mediaType(request) !== 'application/json') return jsonError(415, 'unsupported_media_type')
      const body = await readBody(request)
      if (body instanceof Response) return body
      const parsed = pairRequestSchema.safeParse(body)
      if (!parsed.success) return jsonError(400, 'bad_request')
      const { code, ...input } = parsed.data
      if (!(await deps.codes.redeem(code))) return jsonError(401, 'pair_invalid')
      release()
      const { token, device } = await devices.create(input)
      return Response.json({ token, device: { ...device, current: true }, apiVersion: API_VERSION })
    },
  }
}
