import type { Account, CommandHandlers, Hello, ProviderAccount, SessionInfo } from '@scherff/protocol'
import type { Action, CoreEvent, IntentResult, Message } from '@scherff/sdk'
import { createConnectionSecrets, createControl, createMachineRegistry, createToolkitSecrets, createTranscripts } from '../../src/index'
import type { Control, ControlConfig, HubRepo, Transcripts } from '../../src/index'
import { snap } from '../flow/support'
import { interactDefaults, interactRig } from '../interact/support'
import type { InteractRig } from '../interact/support'
import type { InputRigOptions } from '../input/support'
import { defaults } from '../input/support'
import { until } from '../support/helpers'
import type { StoreEnv } from '../support/stores'

export interface ControlRigOptions extends InputRigOptions {
  config?: Partial<ControlConfig>
  hubRepo?: HubRepo
  modelFetch?: typeof fetch
  toolkitFetch?: typeof fetch
}

export interface FakeHubRepo extends HubRepo {
  ensured: number
}

export function fakeHubRepo(over: { gitAvailable?: boolean } = {}): FakeHubRepo {
  let readOnly = false
  let present = false
  const repo: FakeHubRepo = {
    gitAvailable: over.gitAvailable ?? true,
    root: '/hub/git',
    dir: '/hub/git/memory.git',
    get readOnly() {
      return readOnly
    },
    ensured: 0,
    exists: () => present,
    ensure() {
      repo.ensured += 1
      present = true
      return Promise.resolve()
    },
    setReadOnly(on) {
      readOnly = on
    },
    moveAside: () => '/hub/git/moved',
  }
  return repo
}

interface Up {
  sessions?: SessionInfo[]
  accounts?: Account[]
  providerAccounts?: ProviderAccount[]
  providers?: Hello['providers']
  installable?: Hello['installable']
  ownAgents?: Hello['ownAgents']
  favorites?: Hello['favorites']
  handlers?: CommandHandlers
  memory?: true
  toolkit?: true
  toolkitPlugins?: true
  connections?: true
  hubConnections?: true
  connectionKinds?: string[]
  interrupted?: Hello['interrupted']
}

const toolkitFlags = ({ toolkit, toolkitPlugins }: Up): Pick<Hello, 'toolkit' | 'toolkitPlugins'> => ({
  ...(toolkit === undefined ? {} : { toolkit }),
  ...(toolkitPlugins === undefined ? {} : { toolkitPlugins }),
})

type DashboardEvent = Extract<CoreEvent, { type: 'dashboard.updated' }>

export interface ControlRig extends InteractRig {
  control: Control
  transcripts: Transcripts
  up(machineId: string, over?: Up): Promise<void>
  act(action: Action): Promise<IntentResult>
  control_(): Promise<Message[]>
  notices(): Promise<{ code: string; params?: Record<string, string | number> }[]>
  dashboards(): Promise<DashboardEvent[]>
  down(machineId: string): Promise<void>
}

export const ACCOUNTS: Account[] = [
  { id: 'default', isDefault: true, email: 'me@x' },
  { id: 'ab12cd34', isDefault: false, email: 'work@x' },
]

const defaultConfig: ControlConfig = { quota: { warnPercent: 80, criticalPercent: 95 }, agent: { path: '/agent' } }

const controlDefaults: CommandHandlers = {
  launch: () => ({ tag: 'new-tag' }),
  resume: () => undefined,
  stop: () => undefined,
  isHosted: () => ({ hosted: true }),
  isDetached: () => ({ detached: true }),
  stopIfDetached: () => ({ stopped: true }),
  pastSessions: () => ({ sessions: [] }),
  loginStart: () => ({ started: true, key: 'k1' }),
  loginCode: () => undefined,
  loginCancel: () => ({ cancelled: true }),
  providerLogin: () => undefined,
  providerLoginCode: () => undefined,
  accountRemove: () => ({ result: 'removed' }),
  providerInstall: () => undefined,
  repoAdd: (a) => ({ favorite: { label: a.label, path: `/repos/${a.label}` } }),
}

const offline = (() => Promise.reject(new Error('no network in this test'))) as unknown as typeof fetch

export async function controlRig(env: StoreEnv, options: ControlRigOptions = {}): Promise<ControlRig> {
  const r = await interactRig(env, options)
  const transcripts = createTranscripts({ home: env.home, store: r.store, links: r.links, clock: env.clock, log: () => (e) => r.logged.push(e) })
  const control = createControl({
    transcripts,
    hubRepo: options.hubRepo ?? fakeHubRepo(),
    toolkit: { secrets: createToolkitSecrets(env.home), allowLoopbackHttp: true, fetch: options.toolkitFetch ?? offline },
    connections: { secrets: createConnectionSecrets(env.home), ...(options.modelFetch === undefined ? {} : { fetch: options.modelFetch }) },
    store: r.store,
    records: r.records,
    directory: r.directory,
    bus: r.bus,
    clock: options.clock ?? env.clock,
    flow: r.flow,
    links: r.links,
    user: r.input.user,
    machines: () => Promise.resolve(r.machines),
    registry: createMachineRegistry({ store: r.store, clock: options.clock ?? env.clock }),
    config: { ...defaultConfig, ...options.config },
    log: () => (e) => r.logged.push(e),
  })
  const boards: DashboardEvent[] = []
  const publish = r.bus.publish.bind(r.bus)
  r.bus.publish = async (event) => {
    const published = await publish(event)
    if (published.type === 'dashboard.updated') boards.push(published)
    return published
  }
  control.attach()
  const all = { ...r.input.actions, ...r.interactions.actions, ...control.actions } as Record<string, (a: Action) => Promise<IntentResult>>
  const controlMessages = async (): Promise<Message[]> => {
    const conversation = (await r.store.conversations.list()).find((c) => c.kind === 'control')
    return conversation === undefined ? [] : r.store.messages.page(conversation.id, { limit: 200 })
  }
  return {
    ...r,
    control,
    transcripts,
    control_: controlMessages,
    act: (action) => {
      const handler = all[action.type]
      if (handler === undefined) throw new Error(`no handler for ${action.type}`)
      return handler(action)
    },
    notices: async () =>
      (await controlMessages())
        .flatMap((m) => m.blocks)
        .flatMap((b) => (b.type === 'notice' ? [b.params === undefined ? { code: b.code } : { code: b.code, params: b.params }] : [])),
    dashboards: () => Promise.resolve([...boards]),
    async up(machineId, over = {}) {
      const sessions = over.sessions ?? []
      r.connect(
        machineId,
        sessions,
        {
          accounts: over.accounts ?? ACCOUNTS,
          favorites: over.favorites ?? [{ label: 'demo', path: '/w/demo' }],
          ...(over.providerAccounts === undefined ? {} : { providerAccounts: over.providerAccounts }),
          ...(over.providers === undefined ? {} : { providers: over.providers }),
          ...(over.installable === undefined ? {} : { installable: over.installable }),
          ...(over.ownAgents === undefined ? {} : { ownAgents: over.ownAgents }),
          ...(over.memory === undefined ? {} : { memory: over.memory }),
          ...toolkitFlags(over),
          ...(over.connections === undefined ? {} : { connections: over.connections }),
          ...(over.hubConnections === undefined ? {} : { hubConnections: over.hubConnections }),
          ...(over.interrupted === undefined ? {} : { interrupted: over.interrupted }),
          ...(over.connectionKinds === undefined ? {} : { connectionKinds: over.connectionKinds }),
        },
        { ...defaults, ...controlDefaults, ...interactDefaults, ...over.handlers },
      )
      await until(() => sessions.filter((s) => s.connected).every((s) => r.directory.get(`${s.tag}@${machineId}`)?.conversationId !== undefined))
    },
    async down(machineId) {
      r.agents[machineId]?.side.close()
      await until(() => !r.links.isOnline(machineId))
      await r.flow.settled()
    },
  }
}

export const live = (tag: string, over: Partial<SessionInfo> = {}): SessionInfo => snap(tag, { sessionId: `sid-${tag}`, ...over })
