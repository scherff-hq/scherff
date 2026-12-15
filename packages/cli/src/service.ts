import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type Target = 'agent' | 'hub'
export type Platform = 'darwin' | 'linux'

export interface ServiceInput {
  target: Target
  platform: Platform
  home: string
  uid: number
  root: string
  bun: string
  path: string
  dataDir: string
  dataEnv: Record<string, string>
  label?: string
}

export interface Step {
  argv: string[]
  optional: boolean
  attempts?: number
}

export interface ServicePlan {
  label: string
  file: string
  content: string
  log: string
  install: Step[]
  uninstall: Step[]
  cleanup: Step[]
}

const SCRIPTS: Record<Target, { script: string[]; label: string; description: string; logName: string }> = {
  agent: { script: ['packages', 'agent', 'bin', 'scherff-agent.ts'], label: 'scherff.agent', description: 'Scherff agent', logName: 'service.log' },
  hub: { script: ['packages', 'core', 'bin', 'scherff-hub.ts'], label: 'scherff.hub', description: 'Scherff hub', logName: 'service.log' },
}

const STANDARD_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']

export function servicePath(envPath: string, bun: string, home: string): string {
  const entries = [dirname(bun), ...envPath.split(':'), join(home, '.local', 'bin'), ...STANDARD_DIRS]
  return [...new Set(entries.filter((entry) => entry.startsWith('/')))].join(':')
}

function template(name: string): string {
  return readFileSync(join(import.meta.dir, '..', 'templates', name), 'utf8')
}

function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{([A-Z]+)\}\}/g, (_whole, key: string) => values[key] ?? '')
}

function xml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function unitQuote(value: string): string {
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%')}"`
}

function launchd(input: ServiceInput, label: string, log: string, script: string): string {
  const env = { PATH: input.path, ...input.dataEnv }
  const lines = Object.entries(env).flatMap(([key, value]) => [`    <key>${xml(key)}</key>`, `    <string>${xml(value)}</string>`])
  const args = input.target === 'hub' ? ['    <string>serve</string>'] : []
  return fill(template('launchd.plist'), {
    LABEL: xml(label),
    BUN: xml(input.bun),
    SCRIPT: xml(script),
    ARGS: args.join('\n'),
    ROOT: xml(input.root),
    LOG: xml(log),
    ENV: lines.join('\n'),
  })
}

function systemd(input: ServiceInput, log: string, script: string): string {
  const env = { PATH: input.path, ...input.dataEnv }
  const exec = [input.bun, script, ...(input.target === 'hub' ? ['serve'] : [])].map(unitQuote).join(' ')
  return fill(template('systemd.service'), {
    DESCRIPTION: SCRIPTS[input.target].description,
    EXEC: exec,
    ROOT: input.root,
    LOG: log,
    ENV: Object.entries(env)
      .map(([key, value]) => `Environment=${unitQuote(`${key}=${value}`)}`)
      .join('\n'),
  })
}

export function planService(input: ServiceInput): ServicePlan {
  const spec = SCRIPTS[input.target]
  const label = input.label ?? spec.label
  const script = join(input.root, ...spec.script)
  const log = join(input.dataDir, spec.logName)
  if (input.platform === 'darwin') {
    const domain = `gui/${String(input.uid)}`
    const file = join(input.home, 'Library', 'LaunchAgents', `${label}.plist`)
    return {
      label,
      file,
      content: launchd(input, label, log, script),
      log,
      install: [
        { argv: ['launchctl', 'bootout', `${domain}/${label}`], optional: true },
        { argv: ['launchctl', 'bootstrap', domain, file], optional: false, attempts: 5 },
      ],
      uninstall: [{ argv: ['launchctl', 'bootout', `${domain}/${label}`], optional: true }],
      cleanup: [],
    }
  }
  const unit = `${label}.service`
  return {
    label,
    file: join(input.home, '.config', 'systemd', 'user', unit),
    content: systemd(input, log, script),
    log,
    install: [
      { argv: ['systemctl', '--user', 'daemon-reload'], optional: false },
      { argv: ['systemctl', '--user', 'enable', unit], optional: false },
      { argv: ['systemctl', '--user', 'restart', unit], optional: false },
    ],
    uninstall: [{ argv: ['systemctl', '--user', 'disable', '--now', unit], optional: true }],
    cleanup: [{ argv: ['systemctl', '--user', 'daemon-reload'], optional: true }],
  }
}

export function statusStep(plan: ServicePlan, platform: Platform, uid: number): string[] {
  if (platform === 'darwin') return ['launchctl', 'print', `gui/${String(uid)}/${plan.label}`]
  return ['systemctl', '--user', 'is-active', `${plan.label}.service`]
}
