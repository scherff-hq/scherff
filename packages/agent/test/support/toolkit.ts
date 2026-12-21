import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ToolkitStatus } from '@scherff/protocol'
import type { Exec } from '../../src/index'
import { toolkitContext } from '../../src/toolkit/apply'
import { Manifest } from '../../src/toolkit/manifest'
import { manifestPath } from '../../src/toolkit/paths'
import { ToolkitService, type ToolkitServiceDeps } from '../../src/toolkit/toolkit-service'
import type { RemoteEntry, StdioEntry, ToolkitContext } from '../../src/toolkit/types'
import { tempDir } from './sessions'

export const TOKEN = 'tok-7f3a9c'

export const REMOTE: RemoteEntry = { name: 'dpb', kind: 'remote', url: 'https://hub.example/agent/mcp/dpb', headers: 'machine-token' }

export const STDIO: StdioEntry = { name: 'files', kind: 'stdio', command: 'npx', args: ['-y', 'files-mcp'] }

export interface Call {
  cmd: string[]
  env: Record<string, string | undefined> | undefined
}

export const refuseExec: Exec = () => Promise.reject(new Error('no command may run in this test'))

export function toolkitRoots(over: Partial<ToolkitContext> = {}): { ctx: ToolkitContext; home: string; scherffHome: string; manifest: () => Manifest } {
  const root = tempDir('sh-tk-')
  const home = join(root, 'home')
  const scherffHome = join(root, 'scherff')
  mkdirSync(home, { recursive: true })
  const ctx = toolkitContext({
    home,
    scherffHome,
    exec: refuseExec,
    env: { PATH: '/usr/bin' },
    bun: '/opt/bun/bin/bun',
    binDir: '/agent/bin',
    claudeBin: '/fake/claude',
    token: TOKEN,
    timeoutMs: 1000,
    ...over,
  })
  return { ctx, home, scherffHome, manifest: () => Manifest.load(manifestPath(scherffHome)) }
}

export function put(file: string, text: string, mode = 0o600): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text, { mode })
}

export const text = (file: string): string => readFileSync(file, 'utf8')

export const json = (file: string): Record<string, unknown> => JSON.parse(text(file)) as Record<string, unknown>

export function fakeClaude(home: string, behavior: 'store' | 'fail' | 'inert' = 'store'): { exec: Exec; calls: Call[] } {
  const calls: Call[] = []
  const exec: Exec = (cmd, options) => {
    calls.push({ cmd, env: options?.env })
    if (behavior === 'fail') return Promise.resolve({ code: 1, out: 'boom' })
    if (behavior === 'store') {
      const dir = options?.env?.CLAUDE_CONFIG_DIR
      const file = dir === undefined ? join(home, '.claude.json') : join(dir, '.claude.json')
      const root = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { mcpServers?: Record<string, unknown> }) : {}
      const servers = root.mcpServers ?? {}
      const name = cmd[5] ?? ''
      if (cmd[2] === 'add-json') servers[name] = JSON.parse(cmd[6] ?? '{}')
      if (cmd[2] === 'remove') Reflect.deleteProperty(servers, name)
      writeFileSync(file, JSON.stringify({ ...root, mcpServers: servers }, null, 2) + '\n')
    }
    return Promise.resolve({ code: 0, out: '' })
  }
  return { exec, calls }
}

export function serviceRig(behavior: 'store' | 'fail' | 'inert' = 'store', connections?: ToolkitServiceDeps['connections']) {
  const roots = toolkitRoots()
  const fake = fakeClaude(roots.home, behavior)
  const statuses: ToolkitStatus[] = []
  const errors: unknown[] = []
  const service = new ToolkitService({
    scherffHome: roots.scherffHome,
    context: () =>
      toolkitContext({
        home: roots.home,
        scherffHome: roots.scherffHome,
        exec: fake.exec,
        env: { PATH: '/usr/bin' },
        bun: '/opt/bun/bin/bun',
        binDir: '/agent/bin',
        claudeBin: '/fake/claude',
        timeoutMs: 1000,
      }),
    send: (status) => {
      statuses.push(status)
    },
    onError: (e) => {
      errors.push(e)
    },
    ...(connections === undefined ? {} : { connections }),
  })
  return { ...roots, fake, statuses, errors, service }
}
