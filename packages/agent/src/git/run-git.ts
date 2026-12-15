import type { AgentErrorCode } from '@scherff/protocol'
import { AgentFailure, type FailureParams } from '../util/failure'

export interface GitResult {
  code: number
  out: string
  timedOutAfterMs?: number
}

export type RunGit = (cwd: string, args: string[], env?: Record<string, string>, timeoutMs?: number) => Promise<GitResult>

export const GIT_NO_PROMPT = '0'
export const GIT_SSH_BATCH = 'ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=2'

const NETWORK_COMMANDS = new Set(['fetch', 'push', 'clone', 'pull', 'ls-remote'])

const sshConfigured = new Map<string, Promise<boolean>>()

function hasSshConfig(cwd: string, env: Record<string, string>): Promise<boolean> {
  let known = sshConfigured.get(cwd)
  if (known === undefined) {
    known = (async () => {
      const p = Bun.spawn(['git', 'config', '--get', 'core.sshCommand'], { cwd, env, stdout: 'pipe', stderr: 'ignore' })
      const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited])
      return code === 0 && out.trim() !== ''
    })()
    sshConfigured.set(cwd, known)
    known.catch(() => {
      if (sshConfigured.get(cwd) === known) sshConfigured.delete(cwd)
    })
  }
  return known
}

function processEnv(): Record<string, string> {
  const base: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) base[key] = value
  return base
}

export const runGit: RunGit = async (cwd, args, env = {}, timeoutMs) => {
  const merged: Record<string, string> = { ...processEnv(), GIT_TERMINAL_PROMPT: GIT_NO_PROMPT, ...env }
  const network = NETWORK_COMMANDS.has(args[0] ?? '')
  if (network && merged.GIT_SSH_COMMAND === undefined && merged.GIT_SSH === undefined && !(await hasSshConfig(cwd, merged)))
    merged.GIT_SSH_COMMAND = GIT_SSH_BATCH
  const p = Bun.spawn(['git', ...args], { cwd, env: merged, stdout: 'pipe', stderr: 'pipe' })
  const done = Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline =
    timeoutMs === undefined
      ? undefined
      : new Promise<undefined>((resolve) => {
          timer = setTimeout(() => {
            p.kill('SIGKILL')
            resolve(undefined)
          }, timeoutMs)
        })
  try {
    const finished = deadline === undefined ? await done : await Promise.race([done, deadline])
    if (finished === undefined) return { code: 124, out: '', timedOutAfterMs: timeoutMs ?? 0 }
    const [out, err, code] = finished
    return { code, out: code === 0 ? out : `${out}${err}`.trim() }
  } finally {
    clearTimeout(timer)
  }
}

export function gitFailed(result: GitResult, command: string, code: AgentErrorCode = 'git_failed', params: FailureParams = {}): AgentFailure {
  if (result.timedOutAfterMs !== undefined) return new AgentFailure('git_timeout', { command, seconds: Math.ceil(result.timedOutAfterMs / 1000) })
  return new AgentFailure(code, { command, ...params }, result.out)
}

export class RemoteCache {
  private known = new Map<string, string | null>()
  private inflight = new Map<string, Promise<void>>()

  constructor(
    private git: RunGit,
    private onResolved: (cwd: string) => void,
  ) {}

  get(cwd: string): string | undefined {
    const hit = this.known.get(cwd)
    if (hit !== undefined) return hit ?? undefined
    void this.start(cwd)
    return undefined
  }

  peek(cwd: string): string | undefined {
    return this.known.get(cwd) ?? undefined
  }

  async lookup(cwd: string): Promise<string | undefined> {
    await this.start(cwd)
    return this.peek(cwd)
  }

  private start(cwd: string): Promise<void> {
    let run = this.inflight.get(cwd)
    if (!run && !this.known.has(cwd)) {
      this.known.set(cwd, null)
      run = this.resolve(cwd).finally(() => this.inflight.delete(cwd))
      this.inflight.set(cwd, run)
    }
    return run ?? Promise.resolve()
  }

  private async resolve(cwd: string): Promise<void> {
    let url: string | undefined
    try {
      const r = await this.git(cwd, ['remote', 'get-url', 'origin'])
      if (r.code === 0 && r.out.trim() !== '') url = r.out.trim()
    } catch {
      url = undefined
    }
    if (url === undefined) return
    this.known.set(cwd, url)
    this.onResolved(cwd)
  }
}
