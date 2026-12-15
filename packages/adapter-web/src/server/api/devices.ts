import { deviceRevokeRequestSchema } from '@scherff/client/schemas'
import type { WebOptions } from '../../options'
import type { DeviceStore } from '../auth/devices'
import { jsonError } from '../auth/guard'
import { issuePairLink } from '../auth/pair-routes'
import { readJson } from './http'
import type { Route } from './routes'

export interface DevicesDeps {
  options: WebOptions
  devices: DeviceStore
  dataDir: string
}

export function devicesRoutes(deps: DevicesDeps): Route[] {
  const { options, devices } = deps
  return [
    {
      method: 'GET',
      path: 'api/devices',
      async handle(call) {
        const listed = (await devices.list()).map((device) => ({ ...device, current: call.session.id === `device:${device.id}` }))
        return Response.json({ devices: listed })
      },
    },
    {
      method: 'POST',
      path: 'api/devices/pair',
      handle(call) {
        if (call.kind === 'device') return Promise.resolve(jsonError(403, 'forbidden'))
        return Promise.resolve(Response.json(issuePairLink(deps.dataDir, options.publicOrigin, options.basePath)))
      },
    },
    {
      method: 'POST',
      path: 'api/devices/revoke',
      async handle(call) {
        const body = await readJson(call.request, deviceRevokeRequestSchema)
        if (body instanceof Response) return body
        return (await devices.revoke(body.id)) ? Response.json({}) : jsonError(404, 'device_unknown')
      },
    },
  ]
}
