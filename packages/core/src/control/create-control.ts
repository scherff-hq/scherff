import type { PastSession } from '@scherff/protocol'
import type { EventBus } from '../bus/event-bus'
import type { Records } from '../bus/records'
import type { FlowExtension, SessionFlow } from '../flow/session-flow'
import type { ActionHandlers } from '../input/common'
import type { InputExtension, UserInput } from '../input/user-input'
import type { Links } from '../links/links'
import type { SessionDirectory } from '../sessions/directory'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'
import type { Machine, MachineRegistry } from '../wire/machine-registry'
import { AccountSwitch, removeAction } from './accounts'
import { ConnectionHub } from './connections'
import type { ConnectionOptions } from './connections'
import { setModelAction } from './models'
import { continueWithAction } from './continue-with'
import { dismissAction } from './dismiss'
import { ControlChat } from './chat'
import { Tracker } from './common'
import type { ControlConfig, ControlDeps } from './common'
import { Dashboard } from './dashboard'
import { GoneWaiters } from './gone'
import { createIdleReaper, keepOpenAction } from './idle-reaper'
import type { IdleReaper } from './idle-reaper'
import { Launch, pastSessionsOf } from './launch'
import { Reopen } from './reopen'
import { Login } from './login'
import { MemoryHub } from '../memory/memory-hub'
import type { HubRepo } from '../memory/hub-repo'
import { ToolkitHub } from '../toolkit/toolkit-hub'
import type { ToolkitOptions } from '../toolkit/toolkit-hub'
import { machineAddAction } from './machine-add'
import { ProviderLogin } from './provider-login'
import { ownAgentActions } from './own-agents'
import { ProviderInstalls } from './provider-install'
import { repoAddAction } from './repo-add'
import { settingsActions } from './settings'
import { Trust } from './trust'
import { createRepoSync } from '../sync/create-sync'
import type { HubSync } from '../sync/hub-sync'
import { createHandoff } from '../handoff/create-handoff'
import type { HandoffTranscripts } from '../handoff/handoff-steps'

export interface ControlOptions {
  store: Store
  records: Records
  directory: SessionDirectory
  bus: EventBus
  clock: Clock
  flow: SessionFlow
  links: Links
  user: UserInput
  machines: () => Promise<Machine[]>
  registry: Pick<MachineRegistry, 'add' | 'list'>
  transcripts: HandoffTranscripts
  hubRepo: HubRepo
  toolkit: ToolkitOptions
  connections: ConnectionOptions
  config: ControlConfig
  log: (scope: string) => (e: unknown) => void
}

export interface Control {
  actions: ActionHandlers
  dashboard: Dashboard
  launch: Launch
  login: Login
  providerLogin: ProviderLogin
  trust: Trust
  sync: HubSync
  memory: MemoryHub
  toolkit: ToolkitHub
  connections: ConnectionHub
  chat: ControlChat
  reaper: IdleReaper | undefined
  pastSessions(machineId: string, cwd: string, limit?: number, provider?: string): Promise<PastSession[]>
  settled(): Promise<void>
  attach(): () => void
  stop(): void
}

function extensionFor(dashboard: Dashboard, gone: GoneWaiters): FlowExtension {
  const refresh = (): Promise<void> => {
    dashboard.schedule()
    return Promise.resolve()
  }
  return {
    onHook: () => {
      dashboard.schedule()
      return Promise.resolve(undefined)
    },
    afterDone: refresh,
    onTooLong: refresh,
    onMachineOffline: refresh,
    onMachineBack: refresh,
    onStale: refresh,
    onConnected: refresh,
    onEnded: (s) => {
      gone.settle(s.key)
      return refresh()
    },
  }
}

interface Parts {
  dashboard: Dashboard
  launch: Launch
  login: Login
  providerLogin: ProviderLogin
  trust: Trust
  installs: ProviderInstalls
  reaper: IdleReaper | undefined
}

function buildActions(deps: ControlDeps, registry: ControlOptions['registry'], parts: Parts, switcher: AccountSwitch, extra: ActionHandlers): ActionHandlers {
  const { launch, login, providerLogin, trust, reaper } = parts
  return {
    ...settingsActions(deps),
    'session.start': launch.start(),
    'session.resumePast': launch.resumePast(),
    'session.switchAccount': switcher.action(),
    'session.setModel': setModelAction(deps),
    'session.continueWith': continueWithAction(deps),
    'message.dismiss': dismissAction(deps.store, deps.records),
    'session.keepOpen': keepOpenAction(deps, reaper),
    'account.loginStart': login.start(),
    'account.loginCode': login.code(),
    'account.loginCancel': login.cancel(),
    'account.remove': removeAction(deps),
    'trust.answer': trust.answer(),
    'provider.install': parts.installs.action(),
    ...ownAgentActions(deps),
    'repo.add': repoAddAction(deps),
    'machine.add': machineAddAction(deps, registry),
    'provider.login': providerLogin.start(),
    'provider.loginCode': providerLogin.code(),
    ...extra,
  }
}

function listen(links: Links, parts: Parts, failure: (e: unknown) => void): () => void {
  const { dashboard, login, providerLogin, trust } = parts
  const stops = [
    dashboard.attach(),
    links.onMessage('login', (machineId, msg) => {
      login.onEvent(machineId, msg.event).catch(failure)
    }),
    links.onMessage('loginPrompt', (machineId, msg) => {
      providerLogin
        .onEvent(machineId, msg.provider, { kind: 'prompt', url: msg.url, ...(msg.userCode === undefined ? {} : { userCode: msg.userCode }) })
        .catch(failure)
    }),
    links.onMessage('loginResult', (machineId, msg) => {
      providerLogin
        .onEvent(machineId, msg.provider, {
          kind: 'result',
          ok: msg.ok,
          ...(msg.reason === undefined ? {} : { reason: msg.reason }),
          ...(msg.code === undefined ? {} : { code: msg.code }),
          ...(msg.email === undefined ? {} : { email: msg.email }),
        })
        .catch(failure)
    }),
    links.onMessage('trustRequest', (machineId, msg) => {
      trust.onRequest(machineId, msg.requestId, msg.cwd).catch(failure)
    }),
    links.onMessage('trustCancel', (machineId, msg) => {
      trust.onCancel(machineId, msg.requestId).catch(failure)
    }),
    links.onGone((machineId) => {
      login.gone(machineId)
      providerLogin.gone(machineId)
      trust.onGone(machineId).catch(failure)
    }),
  ]
  return combined(...stops)
}

function controlDeps(options: ControlOptions, chat: ControlChat, tracker: Tracker, refresh: () => void): ControlDeps {
  return {
    store: options.store,
    records: options.records,
    directory: options.directory,
    bus: options.bus,
    clock: options.clock,
    links: options.links,
    machines: options.machines,
    config: options.config,
    chat,
    tracker,
    refresh,
    log: options.log,
  }
}

async function settledOf(tracker: Tracker, dashboard: Dashboard): Promise<void> {
  await tracker.settled()
  await dashboard.settled()
  await tracker.settled()
}

function loginInput(parts: Parts): NonNullable<InputExtension['secret']> {
  return async (conversation, text) => (await parts.login.secret(conversation, text)) ?? (await parts.providerLogin.secret(conversation, text))
}

function partsOf(deps: ControlDeps, dashboard: Dashboard, launch: Launch, installs: ProviderInstalls): Parts {
  return {
    dashboard,
    launch,
    login: new Login(deps),
    providerLogin: new ProviderLogin(deps),
    trust: new Trust(deps),
    installs,
    reaper: createIdleReaper(deps),
  }
}

function combined(...stops: (() => void)[]): () => void {
  return () => {
    for (const stop of stops) stop()
  }
}

function connectionsOf(deps: ControlDeps, options: ConnectionOptions, toolkit: ToolkitHub, dashboard: Dashboard): ConnectionHub {
  const connections = new ConnectionHub(deps, options)
  dashboard.setConnections(connections)
  toolkit.setConnections(connections)
  connections.onChange(() => {
    toolkit.broadcast()
    dashboard.schedule()
  })
  return connections
}

export function createControl(options: ControlOptions): Control {
  const failure = options.log('control')
  const chat = new ControlChat(options.store, options.records)
  const tracker = new Tracker(failure)
  const deps = controlDeps(options, chat, tracker, () => {
    dashboard.schedule()
  })
  const installs = new ProviderInstalls(deps)
  const dashboard = new Dashboard(deps, options.bus, installs)
  const launch = new Launch(deps)
  const memory = new MemoryHub(deps, options.hubRepo)
  dashboard.setMemory(memory)
  const toolkit = new ToolkitHub(deps, options.toolkit)
  dashboard.setToolkit(toolkit)
  const connections = connectionsOf(deps, options.connections, toolkit, dashboard)
  const gone = new GoneWaiters(options.clock)
  const parts = partsOf(deps, dashboard, launch, installs)
  const repoSync = createRepoSync(deps, launch)
  const reopen = new Reopen(deps, launch)
  options.flow.extend(extensionFor(dashboard, gone))
  options.flow.extend(repoSync.extension)
  const handoff = createHandoff(deps, options.transcripts, gone)
  options.user.extend({ ...handoff.extension, secret: loginInput(parts) })
  const unbound = options.directory.onAttached((machineId, tag, conversationId) => {
    launch.refs.bound(machineId, tag, conversationId).catch(failure)
  })
  const stop = (): void => {
    unbound()
    parts.reaper?.stop()
    dashboard.stop()
    gone.dispose()
  }
  return {
    ...parts,
    chat,
    sync: repoSync.sync,
    memory,
    toolkit,
    connections,
    actions: buildActions(deps, options.registry, parts, new AccountSwitch(deps, launch, gone, options.transcripts), {
      ...repoSync.actions,
      ...handoff.actions,
      ...memory.actions(),
      ...toolkit.actions(),
      ...connections.actions(),
    }),
    pastSessions: (machineId, cwd, limit, provider) => pastSessionsOf(deps, machineId, cwd, limit, provider),
    settled: () => settledOf(tracker, dashboard),
    attach() {
      const detach = combined(listen(options.links, parts, failure), repoSync.attach(), handoff.attach(), memory.attach(), toolkit.attach(), reopen.attach())
      parts.reaper?.start()
      return () => {
        detach()
        stop()
      }
    },
    stop,
  }
}
