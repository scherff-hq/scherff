import { presenceRequestSchema, pushRegisterRequestSchema } from '@scherff/client/schemas'
import { jsonError } from '../auth/guard'
import type { PushTokens } from '../push/tokens'
import { readJson } from './http'
import type { SocketHub } from './socket'
import type { Route } from './routes'

const DEVICE_PREFIX = 'device:'

export interface PushDeps {
  tokens: PushTokens
  hub: SocketHub
}

export function pushRoutes(deps: PushDeps): Route[] {
  const { tokens, hub } = deps
  return [
    {
      method: 'POST',
      path: 'api/push/register',
      async handle(call) {
        if (call.kind !== 'device') return jsonError(403, 'forbidden')
        const body = await readJson(call.request, pushRegisterRequestSchema)
        if (body instanceof Response) return body
        await tokens.register(call.session.id.slice(DEVICE_PREFIX.length), body.token)
        return Response.json({})
      },
    },
    {
      method: 'POST',
      path: 'api/push/unregister',
      async handle(call) {
        if (call.kind !== 'device') return jsonError(403, 'forbidden')
        await tokens.unregister(call.session.id.slice(DEVICE_PREFIX.length))
        return Response.json({})
      },
    },
    {
      method: 'POST',
      path: 'api/presence',
      async handle(call) {
        const body = await readJson(call.request, presenceRequestSchema)
        if (body instanceof Response) return body
        hub.setVisible(call.session.id, body.clientId ?? '', body.visible, body.idleSeconds ?? 0)
        return Response.json({})
      },
    },
  ]
}
