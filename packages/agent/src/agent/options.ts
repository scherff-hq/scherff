import type { Account } from '../accounts/accounts'
import type { Usage } from '../accounts/usage-probe'
import type { SpawnChild } from '../acp/types'
import type { AgentConfig } from '../config/agent-config'
import type { RunGit } from '../git/run-git'
import type { AgentPlugin } from '../plugin'
import type { AwakeProcess } from '../tmux/keep-awake'
import type { Clock } from '../util/clock'
import type { ScriptFetch } from '../providers/install'
import type { Exec } from '../util/exec'

export interface AgentRuntime {
  exec?: Exec
  git?: RunGit
  clock?: Clock
  userHome?: string
  processPath?: string
  fetch?: ScriptFetch
  projectsDir?: string
  wrapperPath?: string
  acpUsageExec?: Exec
  security?: Exec
  usageProbe?: (account: Account) => Promise<Usage | undefined>
  awake?: () => AwakeProcess
  platform?: NodeJS.Platform
  spawn?: SpawnChild
  loginPollMs?: number
  bootId?: () => Promise<string | undefined>
}

export interface CreateAgentOptions {
  config: AgentConfig
  home?: string
  plugins?: readonly AgentPlugin[]
  runtime?: AgentRuntime
}
