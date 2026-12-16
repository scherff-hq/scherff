import { accountEnv, withEnv, type Account } from '../accounts/accounts'
import { shouldBridge } from './bridge-args'
import { bridgeMcpConfig, loadUserSettings, mergeSessionSettings, takeSettingsFlag, type SessionWiring } from './session-settings'

export type LaunchEnv = Record<string, string | undefined>

export interface LaunchPlan {
  args: string[]
  env: LaunchEnv
}

export function launchedTag(env: LaunchEnv): string | undefined {
  return env.SCHERFF_LAUNCHED === '1' && env.SCHERFF_TAG ? env.SCHERFF_TAG : undefined
}

export function buildLaunch(argv: string[], account: Account, baseEnv: LaunchEnv, wiring: SessionWiring, newTag: () => string): LaunchPlan {
  const env = withEnv(baseEnv, accountEnv(account))
  delete env.SCHERFF_LAUNCHED
  if (!shouldBridge(argv)) {
    delete env.SCHERFF_TAG
    delete env.SCHERFF_ACCOUNT_RESOLVED
    return { args: argv, env }
  }
  const taken = takeSettingsFlag(argv)
  const settings = mergeSessionSettings(taken.value === undefined ? {} : loadUserSettings(taken.value), wiring)
  env.SCHERFF_TAG = launchedTag(baseEnv) ?? newTag()
  env.SCHERFF_ACCOUNT_RESOLVED = account.id
  env.SCHERFF_ARGS = JSON.stringify(argv)
  const args = [
    '--mcp-config',
    bridgeMcpConfig(wiring),
    '--settings',
    JSON.stringify(settings),
    '--dangerously-load-development-channels',
    'server:scherff',
    ...taken.argv,
  ]
  return { args, env }
}
