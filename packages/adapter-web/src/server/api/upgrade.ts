import { isUpgrade, jsonError } from '../auth/guard'
import type { GuardPass } from '../auth/guard'
import { apiOfUrl } from './compat'
import type { SocketData } from './socket'

export function upgradeSocket(request: Request, passed: GuardPass, bound: Bun.Server<SocketData>): Response | undefined {
  if (request.method !== 'GET' || !isUpgrade(request)) return jsonError(400, 'upgrade_required')
  const url = new URL(request.url)
  const raw = url.searchParams.get('since')
  const since = raw !== null && /^\d+$/.test(raw) ? Number(raw) : undefined
  const data: SocketData = { sessionId: passed.session.id, kind: passed.kind, check: passed.check, since, api: apiOfUrl(url) }
  const headers = passed.renewed === undefined ? {} : { headers: { 'set-cookie': passed.renewed } }
  return bound.upgrade(request, { data, ...headers }) ? undefined : jsonError(400, 'upgrade_failed')
}
