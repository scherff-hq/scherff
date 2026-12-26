import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { subagentsConfigSchema, saveAgentFavorites } from '../config/agent-config'
import type { AgentCore } from '../core/agent-core'
import type { AgentCoreDeps } from '../core/deps'
import { validSessionId } from '../git/remote'
import { ActivityStreams } from '../acp/activity-streams'
import { toolkitContext } from '../toolkit/apply'
import { ToolkitService } from '../toolkit/toolkit-service'
import { PluginService } from '../toolkit/plugins/plugin-service'
import { MemoryService } from '../memory/memory-service'
import { MEMORY_NET_TIMEOUT_MS } from '../memory/memory-repo'
import { MEMORY_DIR_NAME } from '../memory/memory-text'
import { effectiveRollover } from '../memory/settings'
import { CLAUDE_MODELS } from '../claude/models'
import { PaneTerminal } from '../tmux/pane-terminal'
import { QuestionTyper } from '../tmux/question-typer'
import { TermStreams } from '../tmux/term-stream'
import { lastExchange } from '../transcript/exchange'
import { encodeCwd, listPastSessions } from '../transcript/resume-index'
import { readSubagentContexts, readSubagents } from '../transcript/subagents'
import type { LocalApi } from '../local/local-api'
import pkg from '../../package.json'
import type { AgentParts } from './parts'

export interface CoreLinks {
  core(): AgentCore
  api(): LocalApi | undefined
}

function transcriptLookup(parts: AgentParts): NonNullable<AgentCoreDeps['transcriptPath']> {
  return (sessionId, cwd) => {
    if (cwd === undefined || !validSessionId(sessionId)) return undefined
    const path = join(parts.projectsDir, encodeCwd(cwd), `${sessionId}.jsonl`)
    return existsSync(path) ? path : undefined
  }
}

function sessionReaders(
  parts: AgentParts,
): Pick<AgentCoreDeps, 'listPast' | 'recap' | 'subagents' | 'subagentContexts' | 'transcriptPath' | 'drainMirror' | 'isExpected'> {
  const limits = subagentsConfigSchema.parse(parts.options.config.subagents ?? {})
  return {
    listPast: (cwd, limit) => listPastSessions(parts.projectsDir, cwd, limit),
    recap: (path) => lastExchange(path),
    subagents: (path, now) => readSubagents(path, limits, now),
    subagentContexts: (path) => readSubagentContexts(path, limits.tailBytes),
    transcriptPath: transcriptLookup(parts),
    drainMirror: (tag) => parts.tails.drain(tag),
    isExpected: (tag) => parts.launcher.expected.has(tag),
  }
}

function persistence(parts: AgentParts): Pick<AgentCoreDeps, 'addFavorite' | 'handoff' | 'onAccountsChanged'> {
  return {
    addFavorite: (favorite) => {
      const next = [...parts.favorites, favorite]
      saveAgentFavorites(parts.home, next)
      parts.favorites = next
    },
    handoff: {
      git: parts.git,
      configDir: (accountId) => parts.accounts.list().find((a) => a.id === accountId && !a.isDefault)?.dir ?? join(parts.userHome, '.claude'),
    },
    onAccountsChanged: () => {
      if (parts.lifecycle.stopped) return
      parts.usage.refresh()
      parts.acpModels.refresh().catch(parts.failure('models'))
    },
  }
}

function memoryService(parts: AgentParts, links: CoreLinks): MemoryService {
  const { config } = parts.options
  return new MemoryService({
    userHome: parts.userHome,
    machine: config.name,
    hubUrl: config.hubUrl,
    token: config.token,
    git: parts.git,
    clock: parts.clock,
    netTimeoutMs: MEMORY_NET_TIMEOUT_MS,
    claudeAccounts: () => parts.accounts.list().flatMap((a) => (a.isDefault || a.dir === undefined ? [] : [{ id: a.id, dir: a.dir }])),
    geminiConfigured: () => parts.providers.active.some((p) => p.id === 'gemini'),
    codexConfigured: () => parts.providers.active.some((p) => p.id === 'codex'),
    send: (status) => {
      if (!parts.lifecycle.stopped) links.core().onMemoryStatus(status)
    },
    onError: parts.failure('memory'),
  })
}

function toolkitService(parts: AgentParts, links: CoreLinks): ToolkitService {
  return new ToolkitService({
    scherffHome: parts.home,
    context: () => toolkitContext({ home: parts.userHome, scherffHome: parts.home, exec: parts.exec }),
    send: (status) => {
      if (!parts.lifecycle.stopped) links.core().onToolkitStatus(status)
    },
    onError: parts.failure('toolkit'),
    connections: parts.connections,
  })
}

function pluginService(parts: AgentParts, memory: MemoryService): PluginService {
  return new PluginService({
    git: parts.git,
    memoryDir: join(parts.userHome, MEMORY_DIR_NAME),
    edit: (folders, change) => memory.edit(folders, change),
  })
}

function claudeModelDeps({ table, modelMenu }: AgentParts, links: CoreLinks): Pick<AgentCoreDeps, 'modelMenu' | 'claudeModels'> {
  return {
    modelMenu,
    claudeModels: {
      offered: CLAUDE_MODELS,
      of: (sessionId) => table.models.of(sessionId),
      pick: (tag, model) => {
        const s = table.get(tag)
        if (s === undefined) return
        table.models.pick(s, model)
        links.core().onBridgeChange(s)
      },
    },
  }
}

function folderDeps(parts: AgentParts): Pick<AgentCoreDeps, 'favorites' | 'isFolder'> {
  return {
    favorites: () => parts.favorites,
    isFolder: (path) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true,
  }
}

export function coreDeps(parts: AgentParts, links: CoreLinks): AgentCoreDeps {
  const { config } = parts.options
  const { table, state, accounts } = parts
  const memory = memoryService(parts, links)
  return {
    machineId: config.machineId,
    name: config.name,
    version: pkg.version,
    ...folderDeps(parts),
    sessions: () => table.list(),
    accounts: () => accounts.list(),
    providerAccounts: () => parts.acpModels.attach(parts.providerAccounts.list()),
    ownsAccount: (accountId) => parts.providerAccounts.find(accountId) !== undefined,
    removeProviderAccount: (accountId) => parts.providerAccounts.remove(accountId),
    storedCwd: (sessionId) => table.storedSession(sessionId)?.cwd,
    storedCwds: () => table.storedCwds(),
    interrupted: () => parts.interrupted.list(),
    sendToBridge: (tag, msg) => links.api()?.sendToBridge(tag, msg) ?? false,
    markBusy: (tag) => {
      table.markBusy(tag)
    },
    markIdle: (tag) => {
      table.markIdle(tag)
    },
    refreshCost: (tag) => table.refreshCostOf(tag),
    setAccountForSession: (sessionId, accountId) => {
      state.setAccountForSession(sessionId, accountId, parts.clock.now())
    },
    launcher: parts.launcher,
    acp: parts.acp,
    logins: accounts,
    providerLogins: parts.providerLogins,
    providerInstaller: { install: (id) => parts.installer.install(id), installable: () => parts.providers.installable() },
    ownAgents: parts.ownAgents,
    typer: new QuestionTyper(parts.exec),
    ...claudeModelDeps(parts, links),
    terminal: new PaneTerminal(parts.exec),
    term: new TermStreams({ exec: parts.exec, send: (msg) => links.core().termMessage(msg), clock: parts.clock }),
    activity: new ActivityStreams({ source: parts.acp, send: (msg) => links.core().termMessage(msg), clock: parts.clock }),
    inboxDir: join(parts.home, 'inbox'),
    scherffHome: parts.home,
    onMemorySettings: (settings) => {
      const cfg = effectiveRollover(settings, config.rollover)
      links.core().setRollover(cfg)
      parts.acp.setRollover(cfg !== undefined)
      memory.apply(settings)
    },
    memory,
    toolkit: toolkitService(parts, links),
    toolkitPlugins: pluginService(parts, memory),
    connections: parts.connections,
    alarmReplyTimeoutMs: config.alarmReplyTimeoutSeconds * 1000,
    clock: parts.clock,
    onError: parts.failure('agent'),
    ...(config.reposDir === undefined ? {} : { reposDir: config.reposDir }),
    ...(config.rollover === undefined ? {} : { rollover: config.rollover }),
    ...sessionReaders(parts),
    ...persistence(parts),
  }
}
