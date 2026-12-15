import { readCookie, sessionCookie } from './cookies'
import type { CookieScope } from './cookies'
import type { DeviceStore } from './devices'
import type { WebSession, WebSessions } from './sessions'

export interface GuardPass {
  ok: true
  kind: 'cookie' | 'device'
  session: WebSession
  check: () => Promise<boolean>
  renewed?: string
}

export type Guard = (request: Request) => Promise<GuardPass | Response>

const WRITE_TYPES = new Set(['application/json', 'multipart/form-data'])

export function jsonError(status: number, code: string): Response {
  return Response.json({ code }, { status })
}

export function mediaType(request: Request): string {
  return (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
}

export function originMatches(request: Request, publicOrigin: string): boolean {
  return request.headers.get('origin') === publicOrigin
}

export function isUpgrade(request: Request): boolean {
  return request.headers.get('upgrade')?.toLowerCase() === 'websocket'
}

const BEARER = /^Bearer ([A-Za-z0-9_-]+)$/i

async function deviceRequest(request: Request, authorization: string, scope: CookieScope, devices: DeviceStore): Promise<GuardPass | Response> {
  const origin = request.headers.get('origin')
  if (origin !== null && origin !== scope.publicOrigin) return jsonError(403, 'forbidden')
  const token = BEARER.exec(authorization)?.[1]
  const device = token === undefined ? undefined : await devices.verify(token)
  if (token === undefined || device === undefined) return jsonError(401, 'unauthorized')
  if (request.method !== 'GET' && request.method !== 'HEAD' && !WRITE_TYPES.has(mediaType(request))) return jsonError(415, 'unsupported_media_type')
  if (!(await devices.touch(device))) return jsonError(401, 'unauthorized')
  const session = { id: `device:${device.id}`, createdAt: device.createdAt, lastSeen: device.lastSeen }
  const check = async (): Promise<boolean> => {
    const current = await devices.verify(token)
    return current !== undefined && (await devices.touch(current))
  }
  return { ok: true, kind: 'device', session, check }
}

export function createGuard(scope: CookieScope, sessions: WebSessions, devices: DeviceStore): Guard {
  return async (request) => {
    const authorization = request.headers.get('authorization')
    if (authorization !== null) return deviceRequest(request, authorization, scope, devices)
    const writes = request.method !== 'GET' && request.method !== 'HEAD'
    if ((writes || isUpgrade(request)) && !originMatches(request, scope.publicOrigin)) return jsonError(403, 'forbidden')
    const cookie = readCookie(request)
    const session = cookie === undefined ? undefined : await sessions.verify(cookie)
    if (cookie === undefined || session === undefined) return jsonError(401, 'unauthorized')
    if (writes && !WRITE_TYPES.has(mediaType(request))) return jsonError(415, 'unsupported_media_type')
    const renewed = (await sessions.touch(session)) ? sessionCookie(cookie, scope) : undefined
    if (!(await sessions.alive(session))) return jsonError(401, 'unauthorized')
    const check = async (): Promise<boolean> => (await sessions.verify(cookie)) !== undefined
    return renewed === undefined ? { ok: true, kind: 'cookie', session, check } : { ok: true, kind: 'cookie', session, check, renewed }
  }
}
