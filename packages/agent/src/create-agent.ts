import { AgentCore } from './core/agent-core'
import { hookToken } from './local/hook-token'
import { startLocalApi, type HubState, type LocalApi, type LocalApiOptions } from './local/local-api'
import { localEndpoint } from './local/endpoint'
import { coreDeps } from './agent/core-deps'
import { localEvents } from './agent/local-events'
import type { CreateAgentOptions } from './agent/options'
import { buildParts } from './agent/parts'
import type { AgentParts } from './agent/parts'
import { wirePlugins } from './agent/plugin-host'
import { AgentTimers } from './agent/timers'
import { MenuWatch } from './tmux/menu-watch'
import { errorText } from './util/exec'
import { WsClientTransport } from './wire/ws-client'

export type { AgentRuntime, CreateAgentOptions } from './agent/options'

export interface Agent {
  readonly core: AgentCore
  start(): Promise<void>
  stop(): Promise<void>
}

function once(run: () => void): () => void {
  let done = false
  return () => {
    if (done) return
    done = true
    run()
  }
}

async function cleanupOrphans(parts: AgentParts): Promise<void> {
  await parts.accounts.cleanupOrphans().catch(parts.failure('accounts'))
  await parts.providerLogins.cleanupOrphans().catch(parts.failure('login'))
}

async function stopServices(parts: AgentParts): Promise<void> {
  await parts.acp.stopAll().catch(parts.failure('acp'))
  await parts.accounts.stop().catch(parts.failure('accounts'))
  await parts.providerLogins.stop().catch(parts.failure('login'))
}

function localApiOptions(parts: AgentParts, core: () => AgentCore, hubState: () => HubState): LocalApiOptions {
  return {
    socketPath: localEndpoint(parts.home).socketPath,
    table: parts.table,
    events: localEvents(parts, core, hubState),
    hookToken: hookToken(parts.home),
  }
}

function menuWatch(parts: AgentParts, core: () => AgentCore): MenuWatch {
  return new MenuWatch({
    exec: parts.exec,
    sessions: () => parts.table.list(),
    isHosted: (tag, pid) => parts.launcher.isHosted(tag, pid),
    hook: (event) => core().onHook(event),
    onError: parts.failure('menus'),
  })
}

function hubLink(parts: AgentParts, config: CreateAgentOptions['config']) {
  let lastError: string | undefined
  const failure = parts.failure('hub')
  const ws = new WsClientTransport({
    url: config.hubUrl,
    token: config.token,
    onError: (e) => {
      lastError = errorText(e)
      failure(e)
    },
  })
  return {
    ws,
    state: (): HubState => ({ connected: ws.open, ...(lastError === undefined ? {} : { lastError }) }),
    clearError: () => {
      lastError = undefined
    },
  }
}

export function createAgent(options: CreateAgentOptions): Agent {
  let api: LocalApi | undefined
  const parts = buildParts(options, () => core)
  const core: AgentCore = new AgentCore(coreDeps(parts, { core: () => core, api: () => api }))
  const { ws, ...hub } = hubLink(parts, options.config)
  const menus = menuWatch(parts, () => core)
  const timers = new AgentTimers({
    clock: parts.clock,
    menus: () => menus.tick(),
    usage: parts.usage,
    pump: () => {
      core.pumpTranscripts()
    },
    onError: parts.failure('transcripts'),
  })

  const plugins = wirePlugins(parts, ws)

  const restoreOnce = once(() => {
    parts.acp.restore().catch(parts.failure('acp'))
  })
  ws.onOpen(() => {
    hub.clearError()
    core.attach(ws)
    core.announce()
    restoreOnce()
    parts.accounts
      .refreshDefault()
      .then(() => {
        if (!parts.lifecycle.stopped) core.onAccountsChanged()
      })
      .catch(parts.failure('accounts'))
  })
  ws.onClose(() => {
    core.detach()
  })

  return {
    core,
    async start() {
      api = await startLocalApi(localApiOptions(parts, () => core, hub.state))
      await cleanupOrphans(parts)
      parts.accounts.repairOnboarding()
      await parts.accounts.refreshDefault().catch(parts.failure('accounts'))
      core.onAccountsChanged()
      plugins.start()
      ws.start()
      timers.start()
    },
    async stop() {
      if (parts.lifecycle.stopped) return
      parts.lifecycle.stopped = true
      timers.stop()
      plugins.stop()
      core.detach()
      ws.close()
      await stopServices(parts)
      parts.tails.stopAll()
      api?.stop()
      parts.awake?.set(false)
    },
  }
}
