import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { loadHubConfig } from '@scherff/core'
import { loadAgentConfig } from '@scherff/agent'
import { textFlag } from './args'
import type { Parsed } from './args'
import type { Host } from './host'
import { dataDirOf, planFor } from './plan'
import type { ServicePlan, Step, Target } from './service'

const RETRY_DELAY_MS = 500

function parseTarget(parsed: Parsed): Target | undefined {
  const target = parsed.words[1]
  return target === 'agent' || target === 'hub' ? target : undefined
}

function problem(host: Host, target: Target, dir: string): string | undefined {
  try {
    if (target === 'agent') {
      loadAgentConfig(dir)
      if (host.which('tmux') === null) return 'tmux is required but was not found on PATH'
    } else {
      if (!existsSync(join(dir, 'hub.json'))) return `no hub config at ${join(dir, 'hub.json')}; run scherff hub init first`
      loadHubConfig(dir)
    }
    return undefined
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return target === 'agent' ? `${detail}; run scherff pair first` : detail
  }
}

function attempt(host: Host, step: Step): boolean {
  const attempts = step.attempts ?? 1
  for (let index = 1; index <= attempts; index += 1) {
    if (host.run(step.argv, step.optional) === 0) return true
    if (index < attempts) Bun.sleepSync(RETRY_DELAY_MS)
  }
  return false
}

function runSteps(host: Host, steps: Step[]): boolean {
  for (const step of steps) {
    if (!attempt(host, step) && !step.optional) {
      host.io.err(`failed: ${step.argv.join(' ')}`)
      return false
    }
  }
  return true
}

function show(host: Host, service: ServicePlan, steps: Step[], verb: string): void {
  host.io.out(`${verb} ${service.file}`)
  if (verb.startsWith('write')) host.io.out(service.content)
  for (const step of steps) host.io.out(`run ${step.argv.join(' ')}`)
}

export function install(host: Host, parsed: Parsed): number {
  const target = parseTarget(parsed)
  if (target === undefined) return usageError(host)
  const { dir } = dataDirOf(host, target)
  const service = planFor(host, target, textFlag(parsed, 'label'))
  if (service === undefined) return 1
  const dry = parsed.flags.has('dry-run')
  const issue = problem(host, target, dir)
  if (issue !== undefined && !dry) {
    host.io.err(issue)
    return 1
  }
  if (issue !== undefined) host.io.out(`note: ${issue}`)
  if (dry) {
    show(host, service, service.install, 'write')
    return 0
  }
  mkdirSync(dirname(service.file), { recursive: true })
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(service.file, service.content, { mode: 0o644 })
  if (!runSteps(host, service.install)) return 1
  host.io.out(`${target} service ${service.label} installed; log ${service.log}`)
  return 0
}

export function uninstall(host: Host, parsed: Parsed): number {
  const target = parseTarget(parsed)
  if (target === undefined) return usageError(host)
  const { dir } = dataDirOf(host, target)
  const service = planFor(host, target, textFlag(parsed, 'label'))
  if (service === undefined) return 1
  if (parsed.flags.has('dry-run')) {
    show(host, service, [...service.uninstall, ...service.cleanup], 'remove')
    return 0
  }
  runSteps(host, service.uninstall)
  rmSync(service.file, { force: true })
  runSteps(host, service.cleanup)
  host.io.out(`${target} service ${service.label} removed; ${dir} was kept`)
  return 0
}

function usageError(host: Host): number {
  host.io.err('expected agent or hub')
  return 2
}
