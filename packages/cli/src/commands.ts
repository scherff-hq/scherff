import { chmodSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { agentConfigSchema, loadAgentConfig, writeFileAtomic } from '@scherff/agent'
import { loadHubConfig } from '@scherff/core'
import { textFlag } from './args'
import type { Parsed } from './args'
import { supportedPlatform } from './host'
import type { Host } from './host'
import { dataDirOf, planFor } from './plan'
import { statusStep } from './service'
import type { Target } from './service'

function failure(host: Host, error: unknown): number {
  host.io.err(error instanceof Error ? error.message : String(error))
  return 1
}

function existingAgentConfig(file: string): Record<string, unknown> {
  if (!existsSync(file)) return {}
  return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
}

export const PAIR_USAGE = 'usage: scherff pair --hub wss://host/agent --machine <id> --token <token> [--name <label>] [--folder <path>] [--repos <path>]'
export const HUB_INIT_USAGE = 'usage: scherff hub init --origin https://panel.example.com [--database postgres://...] [--force]'

function absolutePath(host: Host, value: string): string {
  return resolve(value === '~' || value.startsWith('~/') ? join(host.home, value.slice(1)) : value)
}

function withFolder(host: Host, existing: Record<string, unknown>, folder: string | undefined): unknown[] {
  const favorites = Array.isArray(existing.favorites) ? (existing.favorites as unknown[]) : []
  if (folder === undefined) return favorites
  const path = absolutePath(host, folder)
  const known = favorites.some((favorite) => (favorite as { path?: unknown }).path === path)
  return known ? favorites : [...favorites, { label: basename(path), path }]
}

export function pair(host: Host, parsed: Parsed): number {
  const hubUrl = textFlag(parsed, 'hub', host.env.SCHERFF_HUB_URL)
  const machineId = textFlag(parsed, 'machine', host.env.SCHERFF_MACHINE)
  const token = textFlag(parsed, 'token', host.env.SCHERFF_TOKEN)
  if (hubUrl === undefined || machineId === undefined || token === undefined) {
    host.io.err(PAIR_USAGE)
    return 2
  }
  const home = dataDirOf(host, 'agent').dir
  const file = join(home, 'agent.json')
  try {
    const name = textFlag(parsed, 'name', host.env.SCHERFF_NAME) ?? machineId
    const existing = existingAgentConfig(file)
    const repos = textFlag(parsed, 'repos', host.env.SCHERFF_REPOS)
    const folder = textFlag(parsed, 'folder', host.env.SCHERFF_FOLDER)
    const merged = {
      ...existing,
      hubUrl,
      machineId,
      token,
      name,
      favorites: withFolder(host, existing, folder),
      ...(repos === undefined ? {} : { reposDir: absolutePath(host, repos) }),
    }
    const checked = agentConfigSchema.safeParse(merged)
    if (!checked.success) {
      host.io.err(checked.error.issues.map((issue) => `${issue.path.join('.') || '-'} ${issue.message}`).join('; '))
      return 1
    }
    mkdirSync(home, { recursive: true, mode: 0o700 })
    writeFileAtomic(file, JSON.stringify(merged, null, 2) + '\n', 0o600)
    chmodSync(file, 0o600)
    host.io.out(`paired ${machineId} with ${hubUrl}; config ${file}`)
    if (merged.favorites.length === 0)
      host.io.out(
        'no folder is allowed for sessions yet; run scherff pair again with --folder <absolute path> (and --repos <absolute path> to clone repositories)',
      )
    return 0
  } catch (error) {
    return failure(host, error)
  }
}

export function hubInit(host: Host, parsed: Parsed): number {
  const origin = textFlag(parsed, 'origin')
  if (origin === undefined) {
    host.io.err(HUB_INIT_USAGE)
    return 2
  }
  const home = dataDirOf(host, 'hub').dir
  const file = join(home, 'hub.json')
  if (existsSync(file) && !parsed.flags.has('force')) {
    host.io.err(`${file} exists; pass --force to replace it`)
    return 1
  }
  try {
    const url = new URL(origin)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('origin must start with https:// or http://')
    const database = textFlag(parsed, 'database')
    const config = {
      ...(database === undefined ? {} : { database: { url: database } }),
      adapters: [{ module: '@scherff/adapter-web', options: { publicOrigin: url.origin, trustProxy: url.protocol === 'https:' } }],
    }
    mkdirSync(home, { recursive: true, mode: 0o700 })
    writeFileAtomic(file, JSON.stringify(config, null, 2) + '\n', 0o600)
    loadHubConfig(home)
    host.io.out(`wrote ${file}`)
    host.io.out(`open the panel at ${url.origin}`)
    return 0
  } catch (error) {
    return failure(host, error)
  }
}

function serviceState(host: Host, target: Target): string {
  const plan = planFor(host, target)
  if (plan === undefined) return 'unknown'
  if (!existsSync(plan.file)) return 'not installed'
  const platform = supportedPlatform(host) ?? 'linux'
  return host.run(statusStep(plan, platform, host.uid), true) === 0 ? `running (${plan.label})` : `installed but not running (${plan.label}), see ${plan.log}`
}

async function hubConnectionLine(host: Host, socket: string): Promise<string> {
  if (!existsSync(socket)) return 'hub connection: unknown, the agent is not running'
  const state = await host.hubState(socket)
  if (state === undefined) return 'hub connection: unknown, the agent did not answer'
  if (state.connected) return 'hub connection: connected'
  return state.lastError === undefined ? 'hub connection: not connected' : `hub connection: not connected, last error: ${state.lastError}`
}

function agentLines(host: Host, connection: string): string[] {
  const { dir } = dataDirOf(host, 'agent')
  let config = 'missing, run scherff pair'
  try {
    const loaded = loadAgentConfig(dir)
    config = `ok, machine ${loaded.machineId} -> ${loaded.hubUrl}`
  } catch (error) {
    if (existsSync(join(dir, 'agent.json'))) config = error instanceof Error ? error.message : String(error)
  }
  return [
    `agent config:  ${config}`,
    `agent process: ${existsSync(join(dir, 'daemon.sock')) ? 'socket present' : 'no socket'}`,
    connection,
    `agent service: ${serviceState(host, 'agent')}`,
    `tmux:          ${host.which('tmux') ?? 'not found'}`,
  ]
}

function hubLines(host: Host): string[] {
  const { dir } = dataDirOf(host, 'hub')
  if (!existsSync(join(dir, 'hub.json'))) return []
  return [`hub config:    ${join(dir, 'hub.json')}`, `hub service:   ${serviceState(host, 'hub')}`]
}

export async function status(host: Host): Promise<number> {
  const connection = await hubConnectionLine(host, join(dataDirOf(host, 'agent').dir, 'daemon.sock'))
  for (const line of [...agentLines(host, connection), ...hubLines(host)]) host.io.out(line)
  return 0
}
