import { PLUGIN_NAME, pluginMessageSchema, type AgentError, type AgentToHub, type PluginMessage } from '@scherff/protocol'
import type { Account } from '../accounts/accounts'
import type { AgentPlugin, PluginContext } from '../plugin'
import type { Clock } from '../util/clock'
import type { WsClientTransport } from '../wire/ws-client'
import type { AgentParts } from './parts'
import { providerCommandOf } from './provider-command'

export interface PluginHostOptions {
  plugins: readonly AgentPlugin[]
  home: string
  clock: Clock
  accounts(): Account[]
  env(): Record<string, string | undefined>
  send(msg: AgentToHub): boolean
  failure(scope: string): (e: unknown) => void
}

export class PluginHost {
  private readonly running = new Map<string, AgentPlugin>()
  private active = false

  constructor(private readonly options: PluginHostOptions) {
    const names = new Set<string>()
    for (const plugin of options.plugins) {
      if (!PLUGIN_NAME.test(plugin.name)) throw new Error(`invalid plugin name ${JSON.stringify(plugin.name)}`)
      if (names.has(plugin.name)) throw new Error(`duplicate plugin ${plugin.name}`)
      names.add(plugin.name)
    }
  }

  start(): void {
    this.active = true
    for (const plugin of this.options.plugins) {
      try {
        plugin.start(this.context(plugin.name))
        this.running.set(plugin.name, plugin)
      } catch (e) {
        this.options.failure(`plugin:${plugin.name}`)(e)
      }
    }
  }

  stop(): void {
    this.active = false
    for (const plugin of [...this.running.values()].reverse()) {
      try {
        plugin.stop()
      } catch (e) {
        this.options.failure(`plugin:${plugin.name}`)(e)
      }
    }
    this.running.clear()
  }

  handle(msg: PluginMessage): void {
    const plugin = this.running.get(msg.plugin)
    if (!plugin) {
      const error: AgentError = { code: 'unknown_plugin', params: { plugin: msg.plugin } }
      this.options.send({ type: 'plugin', plugin: msg.plugin, kind: 'error', payload: error })
      return
    }
    try {
      plugin.receive?.(msg.kind, msg.payload)
    } catch (e) {
      this.options.failure(`plugin:${plugin.name}`)(e)
    }
  }

  private context(name: string): PluginContext {
    return {
      send: (kind, payload) => this.active && this.sendFrom(name, kind, payload),
      accounts: () => this.options.accounts().map(({ api, ...rest }) => (api === undefined ? rest : { ...rest, api: { kind: api.kind, models: [] } })),
      home: this.options.home,
      clock: this.options.clock,
      onError: this.options.failure(`plugin:${name}`),
      providerCommand: providerCommandOf({ home: this.options.home, accounts: () => this.options.accounts(), env: () => this.options.env() }),
    }
  }

  private sendFrom(plugin: string, kind: string, payload: unknown): boolean {
    const msg = pluginMessageSchema.safeParse({ type: 'plugin', plugin, kind, payload })
    if (!msg.success) return false
    return this.options.send(msg.data)
  }
}

export function wirePlugins(parts: AgentParts, ws: WsClientTransport): PluginHost {
  const host = new PluginHost({
    plugins: parts.options.plugins ?? [],
    home: parts.home,
    clock: parts.clock,
    accounts: () => parts.accounts.list(),
    env: () => process.env,
    send: (msg) => ws.send(msg),
    failure: (scope) => parts.failure(scope),
  })
  ws.onMessage((msg) => {
    if (msg.type === 'plugin') host.handle(msg)
  })
  return host
}
