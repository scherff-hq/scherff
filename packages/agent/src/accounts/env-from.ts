import type { Exec } from '../util/exec'

export async function resolveEnvFrom(
  envFrom: Record<string, string[]>,
  exec: Exec,
  timeoutMs: number,
  bestEffort: Record<string, string[]> = {},
): Promise<Record<string, string>> {
  const values: Record<string, string> = {}
  for (const [name, cmd] of Object.entries(bestEffort)) {
    const result = await exec(cmd, { timeoutMs, discardStderr: true }).catch(() => ({ code: 1, out: '' }))
    const value = result.out.trim()
    if (result.code === 0 && value !== '') values[name] = value
  }
  for (const [name, cmd] of Object.entries(envFrom)) {
    const result = await exec(cmd, { timeoutMs, discardStderr: true }).catch(() => ({ code: 1, out: '' }))
    const value = result.out.trim()
    if (result.code !== 0 || value === '') throw new Error(`envFrom ${name} failed`)
    values[name] = value
  }
  return values
}
