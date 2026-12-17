import { homedir } from 'node:os'
import { join } from 'node:path'
import { realClaudeBin } from '../accounts/accounts'
import { findBinary } from '../providers/find-binary'
import { t } from '../i18n/t'
import { isSelf } from './bridge-args'

export type ClaudeLookup = { path: string } | { error: string }

function configuredClaude(home: string): string | undefined {
  try {
    return realClaudeBin(home)
  } catch {
    return undefined
  }
}

export function resolveClaude(home: string, selfPath: string, which: (name: string) => string | null = Bun.which, userHome: string = homedir()): ClaudeLookup {
  const configured = join(home, 'claude-path')
  const path = configuredClaude(home) ?? which('claude') ?? findBinary('claude', { userHome, envPath: '' }) ?? ''
  if (path === '') return { error: t('wrapper.claudeNotFound', { path: configured }) }
  if (isSelf(path, selfPath)) return { error: t('wrapper.claudeIsSelf', { claude: path, path: configured }) }
  return { path }
}
