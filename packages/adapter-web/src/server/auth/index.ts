import type { AdapterContext } from '@scherff/sdk'
import type { WebOptions } from '../../options'
import { createDevices } from './devices'
import type { DeviceStore } from './devices'
import { createGuard } from './guard'
import type { Guard } from './guard'
import { createLoginLinks } from './login-links'
import { createPairCodes, createPairRoutes, dropPairCodes } from './pair-routes'
import type { PairRoutes } from './pair-routes'
import { createRateLimit } from './rate-limit'
import type { RateLimitOptions } from './rate-limit'
import { createLoginRoutes } from './routes'
import type { LoginRoutes } from './routes'
import { createSessions } from './sessions'
import type { WebSessions } from './sessions'

export interface Auth {
  guard: Guard
  login: LoginRoutes
  pair: PairRoutes
  sessions: WebSessions
  devices: DeviceStore
  dropPairCodes: () => void
}

export function createAuth(ctx: AdapterContext, options: WebOptions, limits: RateLimitOptions = {}): Auth {
  const sessions = createSessions(ctx.kv, ctx.dataDir)
  const links = createLoginLinks(ctx.kv, ctx.dataDir)
  const limit = createRateLimit(limits)
  const login = createLoginRoutes({ options, locale: options.locale ?? ctx.locale, dataDir: ctx.dataDir, sessions, links, limit })
  const devices = createDevices(ctx.kv, ctx.dataDir, { idleDays: options.deviceIdleDays })
  const pair = createPairRoutes({ options, devices, codes: createPairCodes(ctx.kv, ctx.dataDir), limit: createRateLimit({ perIp: 10, overall: 600 }) })
  return {
    guard: createGuard(options, sessions, devices),
    login,
    pair,
    sessions,
    devices,
    dropPairCodes: () => {
      dropPairCodes(ctx.dataDir)
    },
  }
}
