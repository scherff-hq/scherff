import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { ProviderConfig } from '../config/agent-config'
import type { ProviderAccounts } from '../accounts/provider-accounts'
import type { AcpModels } from '../acp/models'
import { AcpSessions } from '../acp/sessions'
import { spawnChild } from '../acp/spawn'
import { AcpStore } from '../acp/store'
import type { AgentCore } from '../core/agent-core'
import type { AgentState } from '../state/agent-state'
import type { SessionTable } from '../sessions/session-table'
import { hasLiveSession, type KeepAwake } from '../tmux/keep-awake'
import type { Clock } from '../util/clock'
import pkg from '../../package.json'
import type { CreateAgentOptions } from './options'

const HANDOFF_BIN = join(import.meta.dir, '..', '..', 'bin', 'scherff-handoff.ts')

export interface AcpWiring {
  options: CreateAgentOptions
  home: string
  clock: Clock
  table: SessionTable
  state: AgentState
  providers: readonly ProviderConfig[]
  providerAccounts: ProviderAccounts
  acpModels: AcpModels
  awake: KeepAwake | undefined
  core(): AgentCore
  failure(scope: string): (e: unknown) => void
}

export function buildAcp(w: AcpWiring): AcpSessions {
  const { config, runtime } = w.options
  const fail = w.failure('acp')
  return new AcpSessions({
    providers: w.providers,
    acp: config.acp,
    machine: config.name,
    rollover: config.rollover !== undefined,
    version: pkg.version,
    table: w.table,
    store: new AcpStore(w.state, w.clock, config.acp.keepDays),
    clock: w.clock,
    spawn: runtime?.spawn ?? spawnChild,
    inboxDir: join(w.home, 'inbox'),
    mcp: (tag) => ({
      command: process.execPath,
      args: ['--no-env-file', HANDOFF_BIN],
      env: [
        { name: 'SCHERFF_TAG', value: tag },
        { name: 'SCHERFF_DIR', value: w.home },
      ],
    }),
    accountEnv: (provider, accountId) => w.providerAccounts.env(provider, accountId),
    models: (provider, accountId, models) => {
      w.acpModels.learn(provider, accountId, models)
    },
    newId: randomUUID,
    log: (line) => {
      fail(new Error(line))
    },
    sink: {
      hook: (ev, recap) => {
        w.core().onHook(ev, recap).catch(fail)
      },
      bridge: (tag) => {
        const s = w.table.get(tag)
        if (s === undefined) return
        w.awake?.set(hasLiveSession(w.table.list()))
        w.core().onBridgeChange(s)
      },
      mirror: (tag, events) => {
        w.core().onMirror(tag, events)
      },
      permission: (tag, request) => {
        w.core().onPermissionRequest(tag, request)
      },
    },
  })
}
