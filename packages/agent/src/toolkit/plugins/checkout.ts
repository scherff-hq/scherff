import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PLUGIN_NET_TIMEOUT_MS } from '@scherff/protocol'
import type { RunGit } from '../../git/run-git'
import { AgentFailure } from '../../util/failure'

export interface Checkout {
  dir: string
  commit: string
}

export interface CheckoutOptions {
  git: RunGit
  protocols: string
}

export async function withCheckout<T>(options: CheckoutOptions, url: string, ref: string, work: (at: Checkout) => T | Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'scherff-plugin-'))
  const env = { GIT_ALLOW_PROTOCOL: options.protocols, GIT_LFS_SKIP_SMUDGE: '1' }
  const run = async (args: string[], timeoutMs?: number): Promise<string> => {
    const result = await options.git(dir, args, env, timeoutMs)
    if (result.code !== 0) throw new AgentFailure('plugin_unreachable', { url }, result.out.slice(0, 500))
    return result.out.trim()
  }
  try {
    await run(['init', '-q', '--template='])
    await run(['fetch', '-q', '--depth=1', '--no-tags', '--no-recurse-submodules', '--', url, ref], PLUGIN_NET_TIMEOUT_MS)
    await run(['checkout', '-q', '--detach', 'FETCH_HEAD'])
    return await work({ dir, commit: await run(['rev-parse', 'HEAD']) })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
