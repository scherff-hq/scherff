import type { Intent, IntentResult } from '@scherff/sdk'
import { createAdapterHost, createBackend, createPluginActions, createSessionStarter, createStarter, pluginInput } from '../../src/index'
import type { AdapterBackend, AdapterHost, PluginHooksStore } from '../../src/index'
import { controlRig } from '../control/support'
import type { ControlRig } from '../control/support'
import type { StoreEnv } from '../support/stores'

export interface HostRig extends ControlRig {
  host: AdapterHost
  backend: AdapterBackend
  scoped: { scope: string; error: unknown }[]
  hooks: PluginHooksStore
  perform(plugin: string, kind: string, payload?: unknown): Promise<IntentResult>
  intent(intent: Intent): Promise<IntentResult>
}

export async function hostRig(env: StoreEnv, timeoutMs = 50, sessionStartMs = 150): Promise<HostRig> {
  const r = await controlRig(env)
  const scoped: HostRig['scoped'] = []
  const log = (scope: string) => (error: unknown) => {
    scoped.push({ scope, error })
  }
  const actions = createPluginActions(log)
  const hooks: PluginHooksStore = new Map()
  r.input.user.extend(pluginInput(hooks, log))
  const launch = r.control.actions['session.start']
  if (launch === undefined) throw new Error('no session.start handler')
  const startSession = createSessionStarter(
    createStarter({
      store: r.store,
      records: r.records,
      directory: r.directory,
      bus: r.bus,
      clock: env.clock,
      input: r.input.deps,
      launch,
      timeoutMs: sessionStartMs,
    }),
  )
  const backend = createBackend({
    store: r.store,
    input: r.input,
    control: r.control,
    actions: [r.input.actions, r.interactions.actions, r.control.actions, actions.handlers],
  })
  const host = createAdapterHost({
    store: r.store,
    bus: r.bus,
    clock: env.clock,
    locale: 'en',
    messageRetentionDays: 60,
    home: env.home,
    backend,
    log,
    timeoutMs,
    plugins: {
      records: r.records,
      store: r.store,
      links: r.links,
      controlConversation: () => r.control.chat.conversationId(),
      dashboard: r.control.dashboard,
      actions,
      hooks,
      startSession,
    },
  })
  return {
    ...r,
    host,
    backend,
    scoped,
    hooks,
    intent: (intent) => backend.send(intent, 'test'),
    perform: (plugin, kind, payload) =>
      backend.send({ type: 'perform', action: { type: 'plugin.action', plugin, kind, ...(payload === undefined ? {} : { payload }) } }, 'test'),
  }
}
