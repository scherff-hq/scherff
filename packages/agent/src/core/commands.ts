import {
  AgentCommandError,
  COMMAND_NAMES,
  type CommandArgs,
  type CommandHandlers,
  type CommandName,
  type CommandResult,
  type SubagentSnapshot,
} from '@scherff/protocol'
import { accountModel, transcriptModel } from '../connections/session-model'
import type { TerminalOp } from '../tmux/pane-terminal'
import { agentErrorOf, AgentFailure } from '../util/failure'
import type { AccountService } from './accounts'
import { keptModel, launchModel, setClaudeModel } from './claude-model'
import type { AgentAcp, AgentProviderLogins } from './deps'
import { CLAUDE_PROVIDER } from './providers'
import type { CoreContext } from './context'
import type { FileService } from './files'
import type { CwdGuard } from './guard'
import type { HandoffService } from './handoff'
import type { HookRelay } from './hooks'
import type { RepoAdder } from './repo-add'
import type { Rollover } from './rollover'
import type { SyncService } from './sync'
import type { TranscriptStreams } from './transcripts'

export type Handler<N extends CommandName> = (args: CommandArgs<N>) => Promise<CommandResult<N>> | CommandResult<N>

export type FullHandlers = { [N in CommandName]: Handler<N> }

type Group<K extends CommandName> = Pick<FullHandlers, K>

export interface Services {
  ctx: CoreContext
  guard: CwdGuard
  hooks: HookRelay
  transcripts: TranscriptStreams
  sync: SyncService
  repoAdd: RepoAdder
  handoff: HandoffService
  files: FileService
  accounts: AccountService
  rollover: Rollover
}

export function transcriptPathOf(ctx: CoreContext, transcripts: TranscriptStreams, tag: string): string | undefined {
  const session = ctx.deps.sessions().find((s) => s.tag === tag)
  return (session?.sessionId === undefined ? undefined : transcripts.pathOf(session.sessionId)) ?? session?.transcriptPath
}

export function subagentsOf(ctx: CoreContext, transcripts: TranscriptStreams, tag: string): SubagentSnapshot | undefined {
  const path = transcriptPathOf(ctx, transcripts, tag)
  if (path === undefined || !ctx.deps.subagents) return undefined
  return ctx.deps.subagents(path, ctx.clock.now())
}

function bridgeCommands(s: Services): Group<'inbound' | 'verdict' | 'subagents' | 'transcriptResend' | 'pastSessions'> {
  const { deps } = s.ctx
  return {
    inbound: (args) => {
      if (deps.acp?.owns(args.tag) === true) {
        deps.acp.inbound(args.tag, args.text)
        return undefined
      }
      const msg = { type: 'inbound' as const, text: args.text }
      if (!deps.sendToBridge(args.tag, msg)) throw new AgentFailure('session_not_connected', { tag: args.tag })
      deps.markBusy(args.tag)
      return undefined
    },
    verdict: (args) => {
      if (deps.acp?.owns(args.tag) === true) {
        deps.acp.verdict(args.tag, args.requestId, args.behavior, args.optionId)
        s.hooks.answered(args.requestId)
        return undefined
      }
      if (!deps.sendToBridge(args.tag, { type: 'verdict', request_id: args.requestId, behavior: args.behavior }))
        throw new AgentFailure('session_not_connected', { tag: args.tag })
      s.hooks.answered(args.requestId)
      deps.markBusy(args.tag)
      return undefined
    },
    subagents: (args) => subagentsOf(s.ctx, s.transcripts, args.tag),
    transcriptResend: (args) => s.transcripts.flush(args.sessionId, args.fromOffset),
    pastSessions: (args) => {
      const backend = args.provider === undefined ? undefined : acpOf(s, args.provider)
      if (backend !== undefined && args.provider !== undefined) return { sessions: backend.past(args.provider, args.cwd, args.limit) }
      return { sessions: deps.listPast?.(args.cwd, args.limit) ?? [] }
    },
  }
}

function acpOf(s: Services, provider: string): AgentAcp | undefined {
  if (provider === CLAUDE_PROVIDER.id) return undefined
  const { acp } = s.ctx.deps
  if (acp?.has(provider) !== true) throw new AgentFailure('provider_unknown', { provider })
  return acp
}

function launcherCommands(
  s: Services,
): Group<'launch' | 'resume' | 'setModel' | 'stop' | 'stopIfDetached' | 'isDetached' | 'close' | 'isHosted' | 'rolloverStart'> {
  const { launcher, acp } = s.ctx.deps
  const owned = (tag: string): AgentAcp | undefined => (acp?.owns(tag) === true ? acp : undefined)
  return {
    launch: async (args) => {
      const backend = acpOf(s, args.provider)
      s.guard.allowCwd(args.cwd)
      await s.sync.settled(args.cwd)
      s.guard.requireFolder(args.cwd)
      if (backend) return { tag: await backend.start(args.provider, args.cwd, args.name, args.accountId, args.model) }
      const model = (await accountModel(s.ctx.deps, args.accountId, () => args.model)) ?? launchModel(args.model)
      return { tag: await launcher.startNew(args.cwd, args.name, args.accountId, model) }
    },
    resume: async (args) => {
      const backend = acpOf(s, args.provider)
      if (backend) {
        s.guard.allowCwd(args.cwd)
        s.guard.requireFolder(args.cwd)
        await backend.resume(args.provider, args.cwd, args.sessionId, args.name, args.accountId)
        return undefined
      }
      s.guard.allowCwd(args.cwd, args.sessionId)
      s.guard.refuseOpen(args.sessionId)
      await s.sync.settled(args.cwd)
      s.guard.requireFolder(args.cwd)
      const translated = await accountModel(s.ctx.deps, args.accountId, () => transcriptModel(s.ctx.deps, args.sessionId, args.cwd))
      const model = translated ?? keptModel(s.ctx.deps, args.sessionId)
      await launcher.resume(args.cwd, args.sessionId, args.accountId, args.name, model)
      return undefined
    },
    setModel: async (args) => {
      const backend = owned(args.tag)
      if (backend === undefined) return setClaudeModel(s.ctx, args)
      await backend.setModel(args.tag, args.model)
      return undefined
    },
    stop: async (args) => {
      const backend = owned(args.tag)
      if (backend) await backend.end(args.tag)
      else await launcher.stop(args.tag)
      return undefined
    },
    stopIfDetached: async (args) => {
      const backend = owned(args.tag)
      return { stopped: backend ? await backend.end(args.tag) : await launcher.stopIfDetached(args.tag) }
    },
    isDetached: async (args) => ({ detached: owned(args.tag) !== undefined || (await launcher.isDetached(args.tag)) }),
    close: async (args) => {
      const backend = owned(args.tag)
      return { closed: backend ? await backend.end(args.tag) : await launcher.close(args.tag, args.pane) }
    },
    isHosted: async (args) => ({ hosted: owned(args.tag) !== undefined || (await launcher.isHosted(args.tag, args.pid)) }),
    rolloverStart: (args) => {
      s.rollover.start(args.tag, { provider: args.provider, accountId: args.accountId, keep: args.keep })
      return undefined
    },
  }
}

function paneCommands(s: Services): Group<'answerQuestion' | 'terminal' | 'termOpen' | 'termInput' | 'termClose'> {
  const { deps } = s.ctx
  const paneOf = (tag: string) => deps.sessions().find((x) => x.tag === tag)?.pane
  return {
    answerQuestion: async (args) => {
      const pane = paneOf(args.tag)
      if (pane === undefined || !deps.typer) return { result: 'no-pane' }
      return { result: await deps.typer.type(pane, args.questions, args.picks) }
    },
    terminal: async (args) => {
      const pane = paneOf(args.tag)
      if (pane === undefined || !deps.terminal) return { noPane: true }
      return deps.terminal.run(pane, terminalOp(args))
    },
    termOpen: async (args) => {
      const activity = deps.activity?.open(args.tag, args.streamId)
      if (activity !== undefined) return activity
      const pane = paneOf(args.tag)
      if (pane === undefined || !deps.term) return { noPane: true }
      return (await deps.term.open(pane, args.streamId)) ?? { noPane: true }
    },
    termInput: (args) => (deps.term && deps.activity?.has(args.streamId) !== true ? deps.term.input(args.streamId, args.data) : { ok: false }),
    termClose: (args) => {
      deps.term?.close(args.streamId)
      deps.activity?.close(args.streamId)
      return undefined
    },
  }
}

function terminalOp(args: CommandArgs<'terminal'>): TerminalOp {
  const op: TerminalOp = {}
  if (args.type !== undefined) op.type = args.type
  if (args.text !== undefined) op.text = args.text
  if (args.keys !== undefined) op.keys = args.keys
  if (args.screen !== undefined) op.screen = args.screen
  return op
}

function accountCommands(s: Services): Group<'switchAccount' | 'loginStart' | 'loginCode' | 'loginCancel' | 'accountRemove'> {
  return {
    switchAccount: (args) => s.accounts.switchTo(args),
    loginStart: () => s.accounts.loginStart(),
    loginCode: async (args) => {
      await s.ctx.deps.logins.submitCode(args.code)
      return undefined
    },
    loginCancel: (args) => s.accounts.loginCancel(args),
    accountRemove: (args) => s.accounts.remove(args),
  }
}

function gitCommands(s: Services): Group<'handoffPrepare' | 'handoffReceive' | 'syncPrepare' | 'syncApply' | 'localWork' | 'repoAdd'> {
  return {
    handoffPrepare: (args) => s.handoff.prepare(args),
    handoffReceive: (args) => s.handoff.receive(args),
    syncPrepare: (args) => s.sync.prepare(args),
    syncApply: (args) => s.sync.apply(args),
    localWork: (args) => s.sync.localWork(args),
    repoAdd: (args) => s.repoAdd.add(args),
  }
}

function fileCommands(s: Services): Group<'filePut' | 'fileGet' | 'fileDone'> {
  return {
    filePut: (args) => s.files.put(args),
    fileGet: (args) => s.files.get(args),
    fileDone: (args) => s.files.done(args),
  }
}

function providerLoginCommands(s: Services): Group<'providerLogin' | 'providerLoginCode'> {
  const logins = (): AgentProviderLogins => {
    const { providerLogins } = s.ctx.deps
    if (providerLogins === undefined) throw new AgentFailure('not_implemented')
    return providerLogins
  }
  return {
    providerLogin: async (args) => {
      await logins().start(args.provider, { accountId: args.accountId, add: args.add })
      return undefined
    },
    providerLoginCode: (args) => {
      logins().submitCode(args.provider, args.code)
      return undefined
    },
  }
}

function providerInstallCommands(s: Services): Group<'providerInstall'> {
  return {
    providerInstall: async (args) => {
      const installer = s.ctx.deps.providerInstaller
      if (installer === undefined) throw new AgentFailure('not_implemented')
      await installer.install(args.provider)
      return undefined
    },
  }
}

function ownAgentCommands(s: Services): Group<'acpAdd' | 'acpMode' | 'acpRemove'> {
  const service = () => {
    const { ownAgents } = s.ctx.deps
    if (ownAgents === undefined) throw new AgentFailure('not_implemented')
    return ownAgents
  }
  return {
    acpAdd: async (args) => ({ provider: await service().add(args) }),
    acpMode: (args) => {
      service().setMode(args.provider, args.mode)
      return undefined
    },
    acpRemove: (args) => {
      service().remove(args.provider)
      return undefined
    },
  }
}

function memoryCommands(s: Services): Group<'memoryMoveLink' | 'memoryWiden' | 'memoryHandover'> {
  const service = () => {
    const { memory } = s.ctx.deps
    if (memory === undefined) throw new AgentFailure('memory_not_configured')
    return memory
  }
  return {
    memoryMoveLink: (args) => service().moveLink(args),
    memoryWiden: async () => ({ added: await service().widen() }),
    memoryHandover: async (args) => {
      await service().handover(args.url)
      return undefined
    },
  }
}

function toolkitCommands(s: Services): Group<'toolkitImport' | 'toolkitReplace' | 'toolkitForget'> {
  const service = () => {
    const { toolkit } = s.ctx.deps
    if (toolkit === undefined) throw new AgentFailure('not_implemented')
    return toolkit
  }
  return {
    toolkitImport: (args) => service().importEntry(args),
    toolkitReplace: (args) => service().replaceEntry(args),
    toolkitForget: async (args) => {
      await service().forgetEntry(args)
      return undefined
    },
  }
}

function pluginCommands(s: Services): Group<'pluginRead' | 'pluginApply'> {
  const service = () => {
    const { toolkitPlugins } = s.ctx.deps
    if (toolkitPlugins === undefined) throw new AgentFailure('not_implemented')
    return toolkitPlugins
  }
  return {
    pluginRead: (args) => service().read(args.source, args.owned),
    pluginApply: (args) => service().apply(args),
  }
}

export function commandTable(s: Services): FullHandlers {
  return {
    ...providerInstallCommands(s),
    ...ownAgentCommands(s),
    ...providerLoginCommands(s),
    ...bridgeCommands(s),
    ...launcherCommands(s),
    ...paneCommands(s),
    ...accountCommands(s),
    ...gitCommands(s),
    ...fileCommands(s),
    ...memoryCommands(s),
    ...toolkitCommands(s),
    ...pluginCommands(s),
  }
}

export function guarded(table: FullHandlers): CommandHandlers {
  const out: Record<string, (args: unknown) => Promise<unknown>> = {}
  for (const name of COMMAND_NAMES) {
    const run = table[name] as (args: unknown) => unknown
    out[name] = async (args) => {
      try {
        return await run(args)
      } catch (e) {
        throw e instanceof AgentCommandError ? e : new AgentCommandError(agentErrorOf(e))
      }
    }
  }
  return out
}
