import { join } from 'node:path'
import type { Adapter, AdapterContext } from '@scherff/sdk'
import { parseOptions } from './options'
import type { WebOptions } from './options'
import { buildAssets } from './server/assets'
import { createOta } from './server/ota'
import type { Ota } from './server/ota'
import { createApi } from './server/api/routes'
import { createAuth } from './server/auth'
import { startServer } from './server/server'
import type { RunningServer } from './server/server'

export type { WebOptions } from './options'

export interface AdapterTuning {
  recheckMs?: number
  beatMs?: number
  overallLimit?: number
  fcmFetch?: typeof fetch
  voiceFetch?: typeof fetch
}

const NO_OTA: Ota = {
  enabled: false,
  handle: () => Promise.resolve(undefined),
  close: () => undefined,
}

async function startOta(ctx: AdapterContext, parsed: WebOptions): Promise<Ota> {
  try {
    return await createOta({
      dir: join(ctx.dataDir, 'ota'),
      publicOrigin: parsed.publicOrigin,
      basePath: parsed.basePath,
      maxUploadBytes: parsed.otaMaxUploadBytes,
      keepApks: parsed.otaKeepApks,
      keepDesktop: parsed.otaKeepDesktop,
      log: (message) => {
        ctx.log({ level: 'error', message })
      },
    })
  } catch (error) {
    ctx.log({ level: 'error', message: 'updates are unavailable', data: { error: String(error) } })
    return NO_OTA
  }
}

export function createAdapter(options: unknown, tuning: AdapterTuning = {}): Adapter {
  const parsed = parseOptions(options)
  let running: RunningServer | undefined
  let stopApi: (() => void) | undefined
  let stopOta: (() => void) | undefined
  return {
    id: 'web',
    async start(ctx: AdapterContext): Promise<void> {
      if (running !== undefined) throw new Error('Web adapter already started')
      const assets = await buildAssets()
      const auth = createAuth(ctx, parsed, tuning.overallLimit === undefined ? {} : { overall: tuning.overallLimit })
      const api = createApi({
        ctx,
        options: parsed,
        sessions: auth.sessions,
        devices: auth.devices,
        ...(tuning.recheckMs === undefined ? {} : { recheckMs: tuning.recheckMs }),
        ...(tuning.beatMs === undefined ? {} : { beatMs: tuning.beatMs }),
        ...(tuning.fcmFetch === undefined ? {} : { fcmFetch: tuning.fcmFetch }),
        ...(tuning.voiceFetch === undefined ? {} : { voiceFetch: tuning.voiceFetch }),
      })
      const ota = await startOta(ctx, parsed)
      stopOta = () => {
        ota.close()
      }
      api.start()
      stopApi = () => {
        api.stop()
      }
      running = startServer(parsed, assets, auth, api, parsed.locale ?? ctx.locale, ota, (entry) => {
        ctx.log(entry)
      })
      ctx.log({
        level: 'info',
        message: 'web adapter listening',
        data: { hostname: running.hostname, port: running.port, adminPort: running.adminPort, basePath: parsed.basePath },
      })
    },
    stop(): Promise<void> {
      running?.stop()
      stopApi?.()
      stopApi = undefined
      stopOta?.()
      stopOta = undefined
      running = undefined
      return Promise.resolve()
    },
  }
}
