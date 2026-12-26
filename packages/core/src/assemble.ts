import type { Adapter, HubPlugin } from '@scherff/sdk'
import { createAdapterHost } from './bus/adapter-host'
import { createEventBus } from './bus/event-bus'
import type { EventBus } from './bus/event-bus'
import { createRecords } from './bus/records'
import type { Records } from './bus/records'
import { createAlarms } from './alarms/create-alarms'
import { createJobs } from './jobs/create-jobs'
import type { Jobs } from './jobs/create-jobs'
import { agentUrlOf } from './config/hub-config'
import type { HubConfig } from './config/hub-config'
import type { ControlConfig } from './control/common'
import { createControl } from './control/create-control'
import type { Control, ControlOptions } from './control/create-control'
import { createSessionFlow } from './flow/session-flow'
import type { SessionFlow } from './flow/session-flow'
import { createInput } from './input/create-input'
import type { Input } from './input/create-input'
import { createInteractions } from './interact/create-interactions'
import type { Interactions } from './interact/create-interactions'
import { createLinks } from './links/links'
import { createPluginActions } from './plugins/actions'
import { pluginInput } from './plugins/input'
import { createSessionStarter, createStarter } from './plugins/launch'
import type { SessionStart } from './plugins/launch'
import type { PluginActions } from './plugins/actions'
import type { PluginHooksStore, PluginServices } from './plugins/services'
import type { Links } from './links/links'
import { ProviderLabels } from './links/provider-labels'
import { createSessionDirectory } from './sessions/directory'
import type { SessionDirectory } from './sessions/directory'
import { createPresence } from './sessions/presence'
import type { Store } from './store/store'
import { createTranscripts } from './transcripts/create-transcripts'
import type { Transcripts } from './transcripts/create-transcripts'
import type { Clock } from './util/clock'
import type { MachineRegistry } from './wire/machine-registry'
import { WsServer } from './wire/ws-server'
import type { WsServerOptions } from './wire/ws-server'
import { createHubRepo } from './memory/hub-repo'
import type { HubRepo } from './memory/hub-repo'
import { serveMemoryGit } from './memory/git-http'
import { createBackend } from './backend'
import type { ActionHandlers } from './input/common'
import { createToolkitSecrets } from './toolkit/secrets'
import { createMcpProxy } from './toolkit/mcp-proxy'
import { PermissionGuard, createGuardSecrets } from './interact/guard'
import { createConnectionSecrets } from './connections/connection-store'
import { createModelRelay } from './connections/model-proxy'
import type { ModelRelay } from './connections/model-proxy'
import { createChatPlugin } from './chat/plugin'
import type { ChatPlugin } from './chat/plugin'

export interface AssembleOptions {
  home: string
  config: HubConfig
  store: Store
  registry: MachineRegistry
  adapters: Adapter[]
  plugins: HubPlugin[]
  clock: Clock
  allowLoopbackHttp?: boolean
  log: (scope: string) => (e: unknown) => void
}

export interface Assembled {
  port: number
  stop(): Promise<void>
}

interface Base {
  bus: EventBus
  records: Records
  links: Links
  directory: SessionDirectory
  flow: SessionFlow
  detach: (() => void)[]
  stopLinks: () => void
}

function controlConfig(config: HubConfig): ControlConfig {
  const url = agentUrlOf(config)
  return {
    quota: config.quota,
    agent: { path: config.path, ...(url === undefined ? {} : { url }) },
    ...(config.idle === undefined ? {} : { idle: config.idle }),
    ...(config.syncTimeoutSeconds === undefined ? {} : { syncTimeoutSeconds: config.syncTimeoutSeconds }),
  }
}

async function buildBase(options: AssembleOptions): Promise<Base> {
  const { store, registry, clock, log } = options
  const bus = await createEventBus({ store, clock, log })
  const records = createRecords({ store, bus, clock })
  const links = createLinks({ log, labels: await ProviderLabels.load(store.settings) })
  const machines = () => registry.list()
  const directory = await createSessionDirectory({ store, records, clock, favorites: (id) => links.favorites(id), providers: links })
  const flow = createSessionFlow({
    store,
    records,
    directory,
    machines,
    accounts: (machineId, provider) => links.accounts(machineId, provider),
    favorites: (machineId) => links.favorites(machineId),
    isOnline: (machineId) => links.isOnline(machineId),
    log,
    hookReply: (machineId, hookId, response) => links.hookReply(machineId, hookId, response),
  })
  const presence = createPresence({
    directory,
    store,
    records,
    machines,
    isOnline: (id) => links.isOnline(id),
    sink: flow,
    clock,
    graceMs: options.config.machineGraceSeconds * 1000,
    log,
  })
  const detachPresence = presence.attach(links)
  const stopLinks = () => {
    detachPresence()
    links.stop()
  }
  const detach = [flow.attach(links)]
  flow.extend({ onStale: (s) => presence.noticeStale(s) })
  return { bus, records, links, directory, flow, detach, stopLinks }
}

function controlOptions(options: AssembleOptions, base: Base, input: Input, transcripts: Transcripts, hubRepo: HubRepo): ControlOptions {
  const { bus, records, directory, flow, links } = base
  return {
    store: options.store,
    records,
    directory,
    bus,
    clock: options.clock,
    flow,
    links,
    user: input.user,
    machines: () => options.registry.list(),
    registry: options.registry,
    transcripts,
    hubRepo,
    toolkit: { secrets: createToolkitSecrets(options.home), allowLoopbackHttp: options.allowLoopbackHttp ?? false },
    connections: { secrets: createConnectionSecrets(options.home) },
    config: controlConfig(options.config),
    log: options.log,
  }
}

export function moduleActions(modules: {
  input: Input
  interactions: { actions: ActionHandlers }
  guard: { actions: ActionHandlers }
  control: Control
  alarms: { actions: ActionHandlers }
  jobs: { actions: ActionHandlers }
  plugins: PluginActions
}): ActionHandlers[] {
  const { input, interactions, guard, control, alarms, jobs, plugins } = modules
  return [input.actions, interactions.actions, guard.actions, control.actions, alarms.actions, jobs.actions, plugins.handlers]
}

function guardOf(options: AssembleOptions, directory: SessionDirectory): PermissionGuard {
  return new PermissionGuard({
    settings: options.store.settings,
    secrets: createGuardSecrets(options.home),
    connectionSecrets: createConnectionSecrets(options.home),
    directory,
    log: options.log('guard'),
  })
}

function showInteractions(interactions: Interactions, guard: PermissionGuard, control: Control): void {
  const refresh = (): void => {
    control.dashboard.schedule()
  }
  control.dashboard.setGuard(guard)
  guard.onChange(refresh)
  interactions.onAutoAcceptChange(refresh)
}

async function buildModules(options: AssembleOptions, base: Base, pluginActions: PluginActions) {
  const { store, config, clock, log } = options
  const { bus, records, links, directory, flow, detach } = base
  const input = await createInput({ store, records, directory, bus, clock, queue: config.queue, flow, links, machines: () => options.registry.list(), log })
  const guard = guardOf(options, directory)
  const interactions = await createInteractions({ store, records, directory, clock, flow, links, user: input.user, guard, log })
  const transcripts = createTranscripts({ home: options.home, store, links, clock, retentionDays: config.retention.transcriptsDays, log })
  const hubRepo = createHubRepo(options.home)
  const control = createControl(controlOptions(options, base, input, transcripts, hubRepo))
  showInteractions(interactions, guard, control)
  const start = createStarter({
    store,
    records,
    directory,
    bus,
    clock,
    input: input.deps,
    launch: control.launch.begin,
    timeoutMs: config.pluginSessionStartTimeoutSeconds * 1000,
  })
  const alarms = createAlarms({
    store,
    records,
    directory,
    links,
    flow,
    clock,
    config: config.alarms,
    locale: config.locale,
    machines: () => options.registry.list(),
    chat: control.chat,
    dashboard: control.dashboard,
    user: input.user,
    start,
    log,
  })
  const jobs = createJobs({
    store,
    directory,
    links,
    chat: control.chat,
    dashboard: control.dashboard,
    clock,
    config: config.jobs,
    machines: () => options.registry.list(),
    log,
  })
  detach.push(input.attach(), interactions.attach(), transcripts.attach(), control.attach(), alarms.attach(), jobs.attach())
  const backend = createBackend({
    store,
    input,
    control,
    actions: moduleActions({ input, interactions, guard: { actions: guard.actions() }, control, alarms, jobs, plugins: pluginActions }),
  })
  return { input, control, alarms, jobs, start, backend, hubRepo }
}

interface Modules {
  input: Input
  control: Control
  start: SessionStart
}

function pluginServices(options: AssembleOptions, base: Base, modules: Modules, actions: PluginActions): PluginServices {
  const { input, control } = modules
  const hooks: PluginHooksStore = new Map()
  input.user.extend(pluginInput(hooks, options.log))
  return {
    records: base.records,
    store: options.store,
    links: base.links,
    controlConversation: () => control.chat.conversationId(),
    dashboard: control.dashboard,
    actions,
    hooks,
    startSession: createSessionStarter(modules.start),
  }
}

function modelRelay(options: AssembleOptions, control: Control): ModelRelay {
  return createModelRelay({
    settings: options.store.settings,
    tokens: options.store.toolkitTokens,
    secrets: control.connections.secrets,
    log: options.log('model'),
  })
}

function chatOf(options: AssembleOptions, base: Base, control: Control, relay: ModelRelay): ChatPlugin {
  const chat = createChatPlugin({
    store: options.store,
    records: base.records,
    ask: relay.ask,
    secrets: control.connections.secrets,
    dashboard: control.dashboard,
    connections: control.connections,
    clock: options.clock,
    locale: options.config.locale,
    log: options.log,
  })
  control.dashboard.setChat(chat)
  return chat
}

function proxies(options: AssembleOptions, control: Control, relay: ModelRelay, jobs: Jobs): Pick<WsServerOptions, 'mcp' | 'model' | 'job'> {
  return {
    job: (request, id) => jobs.report(request, id),
    mcp: createMcpProxy({
      settings: options.store.settings,
      tokens: options.store.toolkitTokens,
      secrets: control.toolkit.secrets,
      log: options.log('mcp'),
      allowLoopbackHttp: options.allowLoopbackHttp ?? false,
    }),
    model: relay.proxy,
  }
}

export async function assemble(options: AssembleOptions): Promise<Assembled> {
  const { config, registry, log } = options
  const failure = log('core')
  const base = await buildBase(options)
  const pluginActions = createPluginActions(log)
  const { input, control, alarms, jobs, start, backend, hubRepo } = await buildModules(options, base, pluginActions)
  const services = pluginServices(options, base, { input, control, start }, pluginActions)
  const host = createAdapterHost({
    store: options.store,
    bus: base.bus,
    clock: options.clock,
    locale: config.locale,
    messageRetentionDays: config.retention.messagesDays,
    home: options.home,
    backend,
    log,
    plugins: services,
  })
  const relay = modelRelay(options, control)
  const chat = chatOf(options, base, control, relay)
  let server: WsServer | undefined
  const shutdown = async (): Promise<void> => {
    base.stopLinks()
    server?.stop()
    await host.stop()
    await input.term.closeAll()
    for (const stop of base.detach.splice(0)) stop()
    alarms.stop()
    await alarms.settled()
    await jobs.settled()
    control.stop()
    await control.settled()
    await base.flow.settled()
  }
  try {
    await control.chat.conversationId()
    await host.start(options.adapters, [chat, ...options.plugins])
    await control.memory.start()
    server = new WsServer({
      port: config.port,
      hostname: config.hostname,
      path: config.path,
      authenticate: (token) => registry.verify(token),
      onConnection: (conn) => {
        base.links.connect(conn)
      },
      http: (req, rest, machine) => serveMemoryGit(req, rest, machine.id, hubRepo),
      ...proxies(options, control, relay, jobs),
      onError: failure,
      log: failure,
    })
    return { port: server.start(), stop: shutdown }
  } catch (e) {
    await shutdown().catch(failure)
    throw e
  }
}
