import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { z } from 'zod'
import { writeFileAtomic } from '../util/fs'
import { assertEntryName, stdioEnvPath, stdioSpecPath } from './paths'
import type { StdioEntry } from './types'

const specSchema = z.object({ command: z.string().min(1), args: z.array(z.string()) })
const envSchema = z.record(z.string(), z.string())

export function writeStdioSpec(scherffHome: string, entry: StdioEntry): void {
  writeFileAtomic(stdioSpecPath(scherffHome, assertEntryName(entry.name)), JSON.stringify({ command: entry.command, args: entry.args }, null, 2) + '\n', 0o600)
}

export function writeStdioEnv(scherffHome: string, name: string, env: Record<string, string>): void {
  writeFileAtomic(stdioEnvPath(scherffHome, assertEntryName(name)), JSON.stringify(env, null, 2) + '\n', 0o600)
}

export function removeStdio(scherffHome: string, name: string): void {
  rmSync(stdioSpecPath(scherffHome, assertEntryName(name)), { force: true })
  rmSync(stdioEnvPath(scherffHome, name), { force: true })
}

export function pruneStdio(scherffHome: string, keep: readonly string[]): void {
  const dir = dirname(stdioSpecPath(scherffHome, 'x'))
  if (!existsSync(dir)) return
  for (const file of readdirSync(dir)) {
    const name = basename(file, '.json')
    if (file.endsWith('.json') && !keep.includes(name)) removeStdio(scherffHome, name)
  }
}

export function stdioLaunchPlan(scherffHome: string, name: string, base: Record<string, string | undefined>): { cmd: string[]; env: Record<string, string> } {
  const spec = specSchema.parse(JSON.parse(readFileSync(stdioSpecPath(scherffHome, assertEntryName(name)), 'utf8')))
  const envFile = stdioEnvPath(scherffHome, name)
  const secrets = existsSync(envFile) ? envSchema.parse(JSON.parse(readFileSync(envFile, 'utf8'))) : {}
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(base)) if (value !== undefined) env[key] = value
  return { cmd: [spec.command, ...spec.args], env: { ...env, ...secrets } }
}
