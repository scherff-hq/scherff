import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCli } from '../src/cli'
import type { HubState } from '@scherff/agent'
import type { Host } from '../src/host'

let home = ''
let out: string[] = []
let err: string[] = []
let ran: string[][] = []
let hubReply: HubState | undefined

function host(platform: string, extra: Record<string, string> = {}): Host {
  return {
    env: { PATH: '/usr/bin:relative', ...extra },
    platform,
    home,
    uid: 501,
    root: '/opt/scherff',
    bun: '/opt/bun/bin/bun',
    io: { out: (line) => out.push(line), err: (line) => err.push(line) },
    run: (argv) => {
      ran.push(argv)
      return 0
    },
    which: (name) => `/usr/bin/${name}`,
    hubState: () => Promise.resolve(hubReply),
  }
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'scherff-cli-'))
  out = []
  err = []
  ran = []
  hubReply = undefined
})

afterEach(() => {
  rmSync(home, { recursive: true, force: true })
})

const pairArgs = ['pair', '--hub', 'wss://hub.example.com/agent', '--machine', 'laptop', '--token', 'secret-token', '--name', 'Laptop']

test('pair writes a private agent config and refuses a plain ws hub', async () => {
  expect(await runCli(pairArgs, host('linux'))).toBe(0)
  const file = join(home, '.scherff', 'agent.json')
  expect(statSync(file).mode & 0o777).toBe(0o600)
  expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ machineId: 'laptop', name: 'Laptop' })
  expect(await runCli(['pair', '--hub', 'ws://hub.example.com/agent', '--machine', 'laptop', '--token', 't'], host('linux'))).toBe(1)
  expect(err.join('\n')).toContain('hubUrl')
})

test('pair records the allowed folder and repository root and keeps them on a second pairing', async () => {
  const file = join(home, '.scherff', 'agent.json')
  expect(await runCli([...pairArgs, '--folder', '~/code/my-app', '--repos', '/srv/code'], host('linux'))).toBe(0)
  expect(out.join('\n')).not.toContain('no folder is allowed')
  expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
    favorites: [{ label: 'my-app', path: join(home, 'code', 'my-app') }],
    reposDir: '/srv/code',
  })
  expect(await runCli([...pairArgs, '--folder', '/srv/other'], host('linux'))).toBe(0)
  const config = JSON.parse(readFileSync(file, 'utf8')) as { favorites: { path: string }[]; reposDir: string }
  expect(config.favorites.map((favorite) => favorite.path)).toEqual([join(home, 'code', 'my-app'), '/srv/other'])
  expect(config.reposDir).toBe('/srv/code')
})

test('pair reads the folder and repository root from the environment and warns when none is set', async () => {
  expect(await runCli(pairArgs, host('linux'))).toBe(0)
  expect(out.join('\n')).toContain('no folder is allowed for sessions yet')
  out = []
  expect(await runCli(pairArgs, host('linux', { SCHERFF_FOLDER: '/srv/app', SCHERFF_REPOS: '/srv' }))).toBe(0)
  expect(out.join('\n')).not.toContain('no folder is allowed')
  expect(JSON.parse(readFileSync(join(home, '.scherff', 'agent.json'), 'utf8'))).toMatchObject({
    favorites: [{ label: 'app', path: '/srv/app' }],
    reposDir: '/srv',
  })
})

test('install agent needs a pairing first', async () => {
  expect(await runCli(['install', 'agent'], host('linux'))).toBe(1)
  expect(err.join('\n')).toContain('run scherff pair first')
  expect(ran).toEqual([])
})

test('install agent on linux writes a user unit and enables it', async () => {
  const env = { SCHERFF_DIR: join(home, 'agent') }
  await runCli(pairArgs, host('linux', env))
  expect(await runCli(['install', 'agent', '--label', 'scherff.test'], host('linux', env))).toBe(0)
  const unit = readFileSync(join(home, '.config', 'systemd', 'user', 'scherff.test.service'), 'utf8')
  expect(unit).toContain('ExecStart="/opt/bun/bin/bun" "/opt/scherff/packages/agent/bin/scherff-agent.ts"')
  expect(unit).toContain(`Environment="SCHERFF_DIR=${join(home, 'agent')}"`)
  expect(unit).toContain('Environment="PATH=/opt/bun/bin:/usr/bin:')
  expect(unit).not.toContain('relative')
  expect(unit).toContain('KillMode=process')
  expect(unit).not.toContain('network-online')
  expect(ran.map((argv) => argv.join(' '))).toEqual([
    'systemctl --user daemon-reload',
    'systemctl --user enable scherff.test.service',
    'systemctl --user restart scherff.test.service',
  ])
})

test('install agent on macos writes a launch agent and bootstraps it', async () => {
  await runCli(pairArgs, host('darwin'))
  expect(await runCli(['install', 'agent'], host('darwin'))).toBe(0)
  const file = join(home, 'Library', 'LaunchAgents', 'scherff.agent.plist')
  expect(readFileSync(file, 'utf8')).toContain('<string>/opt/scherff/packages/agent/bin/scherff-agent.ts</string>')
  expect(ran.map((argv) => argv.join(' '))).toEqual(['launchctl bootout gui/501/scherff.agent', `launchctl bootstrap gui/501 ${file}`])
})

test('dry run writes and runs nothing', async () => {
  await runCli(pairArgs, host('darwin'))
  expect(await runCli(['install', 'agent', '--dry-run'], host('darwin'))).toBe(0)
  expect(existsSync(join(home, 'Library'))).toBe(false)
  expect(ran).toEqual([])
  expect(out.join('\n')).toContain('<key>KeepAlive</key>')
})

test('uninstall removes the service file and keeps the data', async () => {
  await runCli(pairArgs, host('linux'))
  await runCli(['install', 'agent'], host('linux'))
  expect(await runCli(['uninstall', 'agent'], host('linux'))).toBe(0)
  expect(existsSync(join(home, '.config', 'systemd', 'user', 'scherff.agent.service'))).toBe(false)
  expect(existsSync(join(home, '.scherff', 'agent.json'))).toBe(true)
})

test('hub init writes a private config and install hub passes the serve argument', async () => {
  expect(await runCli(['hub', 'init', '--origin', 'https://panel.example.com/x'], host('linux'))).toBe(0)
  const config = JSON.parse(readFileSync(join(home, '.scherff-hub', 'hub.json'), 'utf8')) as { adapters: { options: { publicOrigin: string } }[] }
  expect(config.adapters[0]?.options.publicOrigin).toBe('https://panel.example.com')
  expect(out.join('\n')).toContain('open the panel at https://panel.example.com')
  expect(await runCli(['hub', 'init', '--origin', 'https://panel.example.com'], host('linux'))).toBe(1)
  expect(await runCli(['install', 'hub'], host('linux'))).toBe(0)
  const unit = readFileSync(join(home, '.config', 'systemd', 'user', 'scherff.hub.service'), 'utf8')
  expect(unit).toContain('scherff-hub.ts" "serve"')
})

test('windows and unknown commands fail clearly', async () => {
  expect(await runCli(['status'], host('win32'))).toBe(1)
  expect(err.join('\n')).toContain('WSL2')
  err = []
  expect(await runCli(['bogus'], host('linux'))).toBe(2)
  expect(err.join('\n')).toContain('usage: scherff pair')
})

test('status reports a missing pairing', async () => {
  expect(await runCli(['status'], host('linux'))).toBe(0)
  expect(out.join('\n')).toContain('missing, run scherff pair')
  expect(out.join('\n')).toContain('hub connection: unknown, the agent is not running')
})

function withSocket(): void {
  mkdirSync(join(home, '.scherff'), { recursive: true })
  writeFileSync(join(home, '.scherff', 'daemon.sock'), '')
}

test('status reports a connected hub', async () => {
  withSocket()
  hubReply = { connected: true }
  expect(await runCli(['status'], host('linux'))).toBe(0)
  expect(out).toContain('hub connection: connected')
})

test('status reports a disconnected hub with the last error', async () => {
  withSocket()
  hubReply = { connected: false, lastError: 'Error: hub connection failed (1006)' }
  expect(await runCli(['status'], host('linux'))).toBe(0)
  expect(out).toContain('hub connection: not connected, last error: Error: hub connection failed (1006)')
  out = []
  hubReply = { connected: false }
  await runCli(['status'], host('linux'))
  expect(out).toContain('hub connection: not connected')
})

test('status says so when the agent socket does not answer', async () => {
  withSocket()
  await runCli(['status'], host('linux'))
  expect(out).toContain('hub connection: unknown, the agent did not answer')
})

test('install agent on macos retries a bootstrap that races the bootout', async () => {
  await runCli(pairArgs, host('darwin'))
  let bootstraps = 0
  const flaky: Host = {
    ...host('darwin'),
    run: (argv) => {
      ran.push(argv)
      if (argv[1] !== 'bootstrap') return 0
      bootstraps += 1
      return bootstraps < 3 ? 5 : 0
    },
  }
  expect(await runCli(['install', 'agent'], flaky)).toBe(0)
  expect(bootstraps).toBe(3)
})

test('a flag before the target does not swallow it', async () => {
  await runCli(pairArgs, host('darwin'))
  expect(await runCli(['install', '--dry-run', 'agent'], host('darwin'))).toBe(0)
  expect(ran).toEqual([])
})
