import { basename } from 'node:path'
import { RpcError, pastSessionSchema } from '@scherff/protocol'
import type { PastSession, ProviderAccount } from '@scherff/protocol'
import type { Action, ActionButton, IntentResult, Ulid } from '@scherff/sdk'
import { OK, refuse } from '../input/common'
import type { ActionHandler, Refusal } from '../input/common'
import { DEFAULT_PROVIDER } from '../providers'
import type { Machine } from '../wire/machine-registry'
import { noticeBlock } from './chat'
import { chosenAccount, isRefusal, rememberAccount, settleLoginOffers, target } from './common'
import type { ControlDeps } from './common'
import { resumeName, scherffTitle } from '../sessions/titles'
import { rememberModel } from './models'
import { LaunchRefs } from './launch-refs'

const NOT_LOGGED_IN = 'account is not logged in'
const REFUSAL_NOTICES: ReadonlySet<string> = new Set([
  'provider_auth',
  'provider_failed',
  'provider_limit',
  'session_open',
  'resume_failed',
  'cwd_refused',
  'cwd_missing',
])

export interface LaunchRequest {
  key: string
  machineId: string
  cwd: string
  sessionId?: string
  start(): Promise<void>
}

export type LaunchGate = (request: LaunchRequest) => Promise<void>

export interface RunOptions {
  sessionId?: string
  provider?: string
  accountId?: string
  gated?: boolean
  report?: Ulid
  onFailed?: (e?: unknown) => Promise<void> | void
}

export interface BeginOptions {
  anyModel?: true
  onTag?: (tag: string) => void
  onFailed?: (refusal?: Refusal) => void
}

export type LaunchSession = (action: Parameters<ActionHandler<'session.start'>>[0], options?: BeginOptions) => Promise<IntentResult>

function notLoggedIn(e: unknown): boolean {
  if (e instanceof RpcError && e.error?.detail?.includes(NOT_LOGGED_IN) === true) return true
  return e instanceof Error && e.message.includes(NOT_LOGGED_IN)
}

function namedRefusal(e: unknown): Refusal | undefined {
  const error = e instanceof RpcError ? e.error : undefined
  return error === undefined || !REFUSAL_NOTICES.has(error.code) ? undefined : refuse(error.code, error.params)
}

function offersModel(list: ProviderAccount[], accountId: string | undefined, model: string): boolean {
  const account = list.find((a) => a.id === accountId)
  return (account?.api?.models ?? account?.models)?.some((m) => m.id === model) === true
}

function modelRefusal(list: ProviderAccount[], accountId: string | undefined, model: string | undefined): Refusal | undefined {
  if (model !== undefined) return offersModel(list, accountId, model) ? undefined : refuse('action_stale')
  const kind = list.find((a) => a.id === accountId)?.api?.kind
  return kind === 'gemini' || kind === 'openai' ? refuse('connection_model_required') : undefined
}

function unknownProvider(machine: Machine, provider: string): Refusal {
  return refuse('provider_unknown', { provider, machine: machine.name })
}

export class Launch {
  gate: LaunchGate | undefined
  private readonly launching = new Set<string>()
  readonly switching = new Set<string>()
  readonly refs: LaunchRefs
  private readonly failure: (e: unknown) => void

  constructor(private readonly deps: ControlDeps) {
    this.failure = deps.log('launch')
    this.refs = new LaunchRefs(deps)
  }

  isLaunching(key: string): boolean {
    return this.launching.has(key)
  }

  run(machine: Machine, key: string, cwd: string, start: () => Promise<void>, options: RunOptions = {}): void {
    if (this.launching.has(key)) {
      this.deps.tracker.track(Promise.resolve(options.onFailed?.()))
      return
    }
    this.launching.add(key)
    const request: LaunchRequest = { key, machineId: machine.id, cwd, ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }), start }
    const gate = options.gated === false ? undefined : this.gate
    this.deps.tracker.track(
      (async () => {
        try {
          await (gate === undefined ? start() : gate(request))
        } catch (e) {
          this.failure(e)
          await options.onFailed?.(e)
          await this.failed(machine, cwd, e, options.report, options.provider, options.accountId)
        } finally {
          this.launching.delete(key)
        }
      })(),
    )
  }

  start(): ActionHandler<'session.start'> {
    return (action) => this.begin(action)
  }

  readonly begin: LaunchSession = async (action, options = {}) => {
    const provider = action.provider ?? DEFAULT_PROVIDER
    const machine = await target(this.deps, action.machineId)
    if (isRefusal(machine)) return machine
    if (!this.deps.links.canLaunch(machine.id, provider)) return unknownProvider(machine, provider)
    const list = this.deps.links.accounts(machine.id, provider)
    const { model } = action
    const unfit =
      options.anyModel === true ? await this.freeModelRefusal(machine, provider, list, action.accountId, model) : modelRefusal(list, action.accountId, model)
    if (unfit !== undefined) return unfit
    const picked = await this.accountFor(machine, provider, list, action.accountId, undefined, action.remember !== false)
    if (picked === undefined) return refuse('action_stale')
    const { accountId } = picked
    if (action.remember !== false) await this.keepModel(machine.id, list, accountId, model)
    const name = action.name?.trim()
    const args = {
      cwd: action.cwd,
      provider,
      ...(name === undefined || name === '' ? {} : { name }),
      ...(accountId === undefined ? {} : { accountId }),
      ...this.modelArg(machine.id, model),
    }
    const { ref } = action
    if (ref !== undefined) this.refs.begin(ref, machine.id)
    this.run(
      machine,
      `new:${machine.id}:${action.cwd}`,
      action.cwd,
      async () => {
        const launched = await this.deps.links.command(machine.id, 'launch', args)
        options.onTag?.(launched.tag)
        if (ref !== undefined) await this.refs.tagged(ref, launched.tag)
      },
      {
        provider,
        ...(accountId === undefined ? {} : { accountId }),
        onFailed: async (e) => {
          options.onFailed?.(namedRefusal(e))
          if (ref !== undefined) await this.refs.failed(ref)
        },
      },
    )
    return OK
  }

  private async keepModel(machineId: string, list: ProviderAccount[], accountId: string | undefined, model: string | undefined): Promise<void> {
    const account = list.find((a) => a.id === accountId)
    if (account !== undefined) await rememberModel(this.deps, machineId, account, model)
  }

  private async freeModelRefusal(
    machine: Machine,
    provider: string,
    list: ProviderAccount[],
    named: string | undefined,
    model: string | undefined,
  ): Promise<Refusal | undefined> {
    const accountId = named ?? (model === undefined ? undefined : (await chosenAccount(this.deps, machine.id, list, provider))?.id)
    const account = list.find((a) => a.id === accountId)
    if (model === undefined || account?.api !== undefined || (account?.models !== undefined && provider !== DEFAULT_PROVIDER))
      return modelRefusal(list, accountId, model)
    const takesModel = provider === DEFAULT_PROVIDER && this.deps.links.supportsConnections(machine.id)
    return takesModel ? undefined : refuse('not_supported', { provider: this.deps.links.providerLabel(machine.id, provider) })
  }

  private modelArg(machineId: string, model: string | undefined): { model?: string } {
    return model !== undefined && this.deps.links.supportsConnections(machineId) ? { model } : {}
  }

  resumePast(): ActionHandler<'session.resumePast'> {
    return async (action) => {
      const machine = await target(this.deps, action.machineId)
      if (isRefusal(machine)) return machine
      const { directory, links } = this.deps
      const { sessionId, cwd } = action
      const provider = await this.providerOf(machine.id, sessionId, action.provider)
      if (provider === undefined || !links.canLaunch(machine.id, provider)) return unknownProvider(machine, provider ?? '')
      const list = links.accounts(machine.id, provider)
      if (action.accountId !== undefined && !list.some((a) => a.id === action.accountId)) return refuse('action_stale')
      await directory.resumeOn(sessionId, machine.id, cwd)
      const known = directory.bySessionId(sessionId)
      if (known?.connected === true && known.status !== 'ended') return OK
      if (this.switching.has(sessionId)) return OK
      const picked = await this.accountFor(machine, provider, list, action.accountId, directory.accountOf(sessionId))
      if (picked === undefined) return refuse('action_stale')
      const { accountId } = picked
      const name = resumeName(await this.deps.store.conversations.findBySession(machine.id, sessionId))
      this.run(
        machine,
        `res:${sessionId}`,
        cwd,
        async () => {
          await links.command(machine.id, 'resume', { cwd, provider, sessionId, ...(accountId === undefined ? {} : { accountId }), ...name })
        },
        { sessionId, provider, ...(accountId === undefined ? {} : { accountId }) },
      )
      return OK
    }
  }

  async reopen(machineId: string, sessionId: string, cwd: string): Promise<void> {
    const { directory, links, store } = this.deps
    const key = `res:${sessionId}`
    const machine = await target(this.deps, machineId)
    const conversation = await store.conversations.findBySession(machineId, sessionId)
    if (isRefusal(machine) || conversation === undefined || this.launching.has(key) || this.switching.has(sessionId)) return
    const list = links.accounts(machineId, DEFAULT_PROVIDER)
    const own = directory.accountOf(sessionId)
    if (own !== undefined && !list.some((a) => a.id === own)) return
    const account = own === undefined ? {} : { accountId: own }
    await new Promise<void>((resolve) => {
      const start = async (): Promise<void> => {
        try {
          await links.command(machineId, 'resume', { cwd, provider: DEFAULT_PROVIDER, sessionId, ...account, ...resumeName(conversation) })
        } finally {
          resolve()
        }
      }
      this.run(machine, key, cwd, start, { gated: false, sessionId, provider: DEFAULT_PROVIDER, ...account })
    })
  }

  private async providerOf(machineId: string, sessionId: string, given: string | undefined): Promise<string | undefined> {
    const { directory, store } = this.deps
    const owner = directory.ownerOf(sessionId)
    const known =
      directory.bySessionId(sessionId)?.provider ??
      (await store.conversations.findBySession(machineId, sessionId))?.provider ??
      (owner === undefined ? undefined : (await store.conversations.findBySession(owner, sessionId))?.provider) ??
      undefined
    return known ?? given
  }

  private loginOffer(machine: Machine, e: unknown, provider: string | undefined, accountId: string | undefined): ActionButton[][] {
    const error = e instanceof RpcError ? e.error : undefined
    if (error?.code !== 'provider_auth' || provider === undefined || !this.deps.links.capabilitiesOf(machine.id, provider).login) return []
    const own = this.deps.links.accounts(machine.id, provider).find((a) => a.id === accountId && !a.isDefault)
    const action: Action = { type: 'provider.login', machineId: machine.id, provider, ...(own === undefined ? {} : { accountId: own.id }) }
    return [[this.deps.records.button(action, { code: 'button_provider_login' })]]
  }

  async failed(machine: Machine, cwd: string, e: unknown, report?: Ulid, provider?: string, accountId?: string): Promise<void> {
    const { links, chat, records } = this.deps
    const actions = this.loginOffer(machine, e, provider, accountId)
    if (actions.length > 0 && provider !== undefined) await settleLoginOffers(this.deps, machine.id, provider)
    const favorite = links.favorites(machine.id).find((f) => f.path === cwd)?.label ?? basename(cwd)
    const several = (await this.deps.machines()).length > 1
    const refusal = namedRefusal(e)
    const blocks = [
      noticeBlock(several ? 'launch_failed_on' : 'launch_failed', several ? { label: favorite, machine: machine.name } : { label: favorite }),
      ...(refusal === undefined ? [] : [noticeBlock(refusal.code, refusal.params)]),
      ...(notLoggedIn(e) ? [noticeBlock('not_logged_in')] : []),
    ]
    if (report === undefined) await chat.say(blocks, { notify: true, actions })
    else await records.createMessage({ conversationId: report, author: { kind: 'system' }, blocks, actions, notify: true })
  }

  private async accountFor(
    machine: Machine,
    provider: string,
    list: ProviderAccount[],
    named: string | undefined,
    own?: string,
    remember = true,
  ): Promise<{ accountId: string | undefined } | undefined> {
    if (named !== undefined) {
      const account = list.find((a) => a.id === named)
      if (account === undefined) return undefined
      if (remember) await rememberAccount(this.deps, machine.id, account, provider)
      return { accountId: named }
    }
    const mine = own === undefined ? undefined : list.find((a) => a.id === own)
    return { accountId: (mine ?? (await chosenAccount(this.deps, machine.id, list, provider)))?.id }
  }
}

export async function pastSessionsOf(deps: ControlDeps, machineId: string, cwd: string, limit?: number, provider?: string): Promise<PastSession[]> {
  if (!deps.links.isOnline(machineId)) return []
  const args = { cwd, ...(limit === undefined ? {} : { limit }), ...(provider === undefined ? {} : { provider }) }
  const reply: unknown = await deps.links.command(machineId, 'pastSessions', args)
  const list: unknown = typeof reply === 'object' && reply !== null && 'sessions' in reply ? reply.sessions : undefined
  if (!Array.isArray(list)) return []
  const sessions = list.flatMap((entry: unknown) => {
    const parsed = pastSessionSchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
  return Promise.all(
    sessions.map(async (session) => {
      const title = scherffTitle(await deps.store.conversations.findBySession(machineId, session.sessionId))
      return title === undefined ? session : { ...session, title }
    }),
  )
}
