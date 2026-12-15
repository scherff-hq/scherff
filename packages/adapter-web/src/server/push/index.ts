import type { AdapterContext } from '@scherff/sdk'
import type { Notification } from '@scherff/client/schemas'
import type { WebOptions } from '../../options'
import type { ClientState } from '../api/client-state'
import type { SocketHub } from '../api/socket'
import type { DeviceStore } from '../auth/devices'
import { createPushDispatcher } from './dispatcher'
import type { PushDispatcher } from './dispatcher'
import { createFcmSender } from './fcm'
import { createPushTokens } from './tokens'
import type { PushTokens } from './tokens'

export interface PushDeps {
  ctx: AdapterContext
  options: WebOptions
  hub: SocketHub
  devices: DeviceStore
  fetch?: typeof fetch
}

export interface Push {
  tokens: PushTokens
  notified(notification: Notification): void
  start(state: ClientState): void
  stop(): void
}

export function createPush(deps: PushDeps): Push {
  const { ctx, options, hub } = deps
  const tokens = createPushTokens(ctx.kv)
  let dispatcher: PushDispatcher | undefined
  return {
    tokens,
    notified(notification) {
      dispatcher?.notified(notification)
    },
    start(state) {
      const file = options.fcmServiceAccountFile
      if (file === undefined) return
      dispatcher = createPushDispatcher({
        ctx,
        tokens,
        sender: createFcmSender({
          file,
          ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
          log: (entry) => {
            ctx.log(entry)
          },
        }),
        delayMs: options.notificationDelaySeconds * 1000,
        active: () => hub.anyVisible(),
        enabled: async () => (await state.prefs()).notificationsEnabled !== false,
        list: () => state.notifications(),
        devices: async () => (await deps.devices.list()).map((device) => device.id),
        current: (notification) => state.stillWanted(notification),
        titleMax: options.pushTitleMaxChars,
        previewMax: options.pushPreviewMaxChars,
      })
      dispatcher.start().catch((error: unknown) => {
        ctx.log({ level: 'error', message: 'push failed to start', data: { error: String(error) } })
      })
    },
    stop() {
      dispatcher?.stop()
      dispatcher = undefined
    },
  }
}
