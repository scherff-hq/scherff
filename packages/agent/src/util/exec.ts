import { appendFileSync } from 'node:fs'
import { join } from 'node:path'

export interface ExecResult {
  code: number
  out: string
  timedOut?: true
}

export interface ExecOptions {
  timeoutMs?: number
  env?: Record<string, string | undefined>
  discardStderr?: boolean
}

export type Exec = (cmd: string[], options?: ExecOptions) => Promise<ExecResult>

function definedEnv(env: Record<string, string | undefined>): Record<string, string> {
  const clean: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) if (value !== undefined) clean[key] = value
  return clean
}

export const runCommand: Exec = async (cmd, options = {}) => {
  const proc = Bun.spawn(cmd, {
    stdout: 'pipe',
    stderr: options.discardStderr === true ? 'ignore' : 'pipe',
    ...(options.env === undefined ? {} : { env: definedEnv(options.env) }),
  })
  const state = { timedOut: false }
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<undefined>((resolve) => {
    if (options.timeoutMs === undefined) return
    timer = setTimeout(() => {
      state.timedOut = true
      proc.kill('SIGKILL')
      resolve(undefined)
    }, options.timeoutMs)
  })
  try {
    const stderr = options.discardStderr === true ? Promise.resolve('') : new Response(proc.stderr).text()
    const read = Promise.all([new Response(proc.stdout).text(), stderr]).then(([out, err]) => out + err)
    const text = await Promise.race([read, expired])
    const code = await proc.exited
    return state.timedOut ? { code, out: text ?? '', timedOut: true } : { code, out: text ?? '' }
  } finally {
    clearTimeout(timer)
  }
}

export function errorText(e: unknown): string {
  const text = e instanceof Error ? `${e.name}: ${e.message}` : String(e)
  return text.replace(/\s+/g, ' ').trim()
}

export function logError(dir: string, scope: string, e: unknown): void {
  try {
    appendFileSync(join(dir, 'daemon.log'), `${new Date().toISOString()} ${scope} ${errorText(e)}\n`)
  } catch {
    return
  }
}
