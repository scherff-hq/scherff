import { probeCwd, probeUsage } from './accounts/usage-probe'
import { join } from 'node:path'
import type { Account } from './accounts/accounts'
import { resolveClaude } from './wrapper/claude-path'
import { loadAgentConfig } from './config/agent-config'
import { scherffHome } from './config/home'
import { createAgent, type Agent } from './create-agent'
import { loadAgentPlugins } from './load-plugins'
import { resolveLocale, setLocale } from './i18n/t'
import { errorText, logError } from './util/exec'

const WRAPPER_PATH = join(import.meta.dir, '..', 'bin', 'claude-scherff.ts')

type Probe = (account: Account, bin: string, cwd: string) => ReturnType<typeof probeUsage>

export function createUsageProbe(
  home: string,
  selfPath: string,
  probe: Probe = probeUsage,
  which?: (name: string) => string | null,
  userHome?: string,
): (account: Account) => ReturnType<typeof probeUsage> {
  return async (account) => {
    const found = resolveClaude(home, selfPath, which, userHome)
    if ('error' in found) return undefined
    return probe(account, found.path, probeCwd(home))
  }
}

type Env = Record<string, string | undefined>

export async function startAgent(env: Env = process.env): Promise<Agent> {
  const home = scherffHome(env)
  const config = loadAgentConfig(home)
  setLocale(resolveLocale(config.locale, env))
  const agent = createAgent({
    config,
    home,
    plugins: await loadAgentPlugins(config.plugins, home),
    runtime: { usageProbe: createUsageProbe(home, WRAPPER_PATH) },
  })
  await agent.start()
  return agent
}

export async function main(env: Env = process.env): Promise<void> {
  let agent: Agent
  try {
    agent = await startAgent(env)
  } catch (e) {
    logError(scherffHome(env), 'startup', e)
    console.error(errorText(e))
    process.exit(1)
  }
  const shutdown = () => {
    void agent.stop().finally(() => {
      process.exit(0)
    })
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}
