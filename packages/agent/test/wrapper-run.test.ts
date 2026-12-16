import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { HookEvent } from '@scherff/protocol'
import { SessionTable, hookToken, localEndpoint, startLocalApi } from '../src/index'
import { openBridge, waitFor } from './support/local'
import { cleanupDirs, tempDir, tempState } from './support/sessions'
import { WRAPPER_BIN, runWrapper, wrapperRoot, type WrapperRoot } from './support/wrapper'

afterEach(cleanupDirs)

const stateOf = (root: WrapperRoot) => JSON.parse(readFileSync(join(root.home, 'state.json'), 'utf8')) as { lastAccounts: Record<string, string> }
const ARGS = /ARGS=(.*)$/m

describe('wrapper end to end', () => {
  test('non-tty without a last account launches the default account with inline bridge and hook configuration', () => {
    const root = wrapperRoot([{ id: 'w1', email: 'w@x' }])
    const r = runWrapper(root, ['-n', 'x'])
    expect(r.code).toBe(0)
    expect(r.out).toContain('CFG=unset')
    const args = ARGS.exec(r.out)?.[1] ?? ''
    expect(args.startsWith('--mcp-config {')).toBe(true)
    expect(args).toContain('--settings {')
    expect(args.endsWith('--dangerously-load-development-channels server:scherff -n x')).toBe(true)
    expect(existsSync(join(root.home, 'state.json'))).toBe(false)
  })

  test('a remembered account applies to bridged and print launches', () => {
    const root = wrapperRoot([{ id: 'w1', email: 'w@x' }])
    writeFileSync(join(root.home, 'state.json'), JSON.stringify({ lastAccounts: { laptop: 'w1' } }))
    expect(runWrapper(root, []).out).toContain(`CFG=${join(root.home, 'accounts/w1')} `)
    expect(runWrapper(root, ['-p', 'hi']).out).toContain(`CFG=${join(root.home, 'accounts/w1')} TAG=unset FOO=unset LEAK=unset ARGS=-p hi`)
  })

  test('--account=value is stripped and remembered for this machine', () => {
    const root = wrapperRoot([{ id: 'w1', email: 'w@x' }])
    const r = runWrapper(root, ['--account=2', '-p', 'hi'])
    expect(r.out).toContain(`CFG=${join(root.home, 'accounts/w1')} TAG=unset FOO=unset LEAK=unset ARGS=-p hi`)
    expect(stateOf(root).lastAccounts).toEqual({ laptop: 'w1' })
    const back = runWrapper(root, ['--account=1', '-p', 'hi'])
    expect(back.out).toContain('CFG=unset ')
    expect(stateOf(root).lastAccounts).toEqual({ laptop: 'default' })
  })

  test('a bad --account and a bare --account without a terminal fail without launching', () => {
    const root = wrapperRoot([{ id: 'w1', email: 'w@x' }])
    const bad = runWrapper(root, ['--account=zz'])
    expect(bad.code).toBe(2)
    expect(bad.out).toBe('')
    expect(bad.err).toBe('scherff: no account matches "zz"\n')
    const bare = runWrapper(root, ['--account'])
    expect(bare.code).toBe(2)
    expect(bare.out).toBe('')
  })

  test('SCHERFF_ACCOUNT selects the account without touching the remembered one', () => {
    const root = wrapperRoot([{ id: 'w1' }, { id: 'h2' }])
    writeFileSync(join(root.home, 'state.json'), JSON.stringify({ lastAccounts: { laptop: 'w1' } }))
    const r = runWrapper(root, ['-n', 'x'], { SCHERFF_TAG: 'T1', SCHERFF_LAUNCHED: '1', SCHERFF_ACCOUNT: 'h2' })
    expect(r.out).toContain(`CFG=${join(root.home, 'accounts/h2')} `)
    expect(stateOf(root).lastAccounts).toEqual({ laptop: 'w1' })
  })

  test('an unreadable agent config warns and continues with the default account, still bridged', () => {
    for (const bad of ['{bad', '{"accounts":[{"id":""}]}']) {
      const root = wrapperRoot([], bad)
      const r = runWrapper(root, ['-n', 'x'])
      expect(r.code).toBe(0)
      expect(r.err).toBe('scherff: config could not be read, continuing with the default account\n')
      expect(r.out).toContain('CFG=unset TAG=')
      expect(r.out).toContain('--dangerously-load-development-channels server:scherff')
      expect(existsSync(join(root.home, 'state.json'))).toBe(false)
    }
  })

  test('the configured locale words the messages', () => {
    const root = wrapperRoot([], { locale: 'tr' })
    expect(runWrapper(root, ['--account=zz']).err).not.toContain('no account matches')
    expect(runWrapper(wrapperRoot(), ['--account=zz'], { LANG: 'tr_TR.UTF-8' }).err).not.toContain('no account matches')
    expect(runWrapper(wrapperRoot([], { locale: 'en' }), ['--account=zz'], { LANG: 'tr_TR.UTF-8' }).err).toContain('no account matches')
  })
})

describe('real claude lookup', () => {
  test('claude-path is used, a broken one falls back to PATH', () => {
    const root = wrapperRoot()
    writeFileSync(join(root.home, 'claude-path'), '/nonexistent/claude\n')
    const r = runWrapper(root, ['-p', 'x'], { PATH: root.home })
    expect(r.code).toBe(0)
    expect(r.out).toContain('ARGS=-p x')
  })

  test('without claude-path and without claude on PATH the launch stops with 127', () => {
    const root = wrapperRoot()
    writeFileSync(join(root.home, 'claude-path'), '/nonexistent/claude\n')
    const r = runWrapper(root, ['-p', 'x'], { PATH: tempDir() })
    expect(r.code).toBe(127)
    expect(r.out).toBe('')
    expect(r.err).toContain('real claude not found')
    expect(r.err).toContain(join(root.home, 'claude-path'))
  })

  test('refuses to run itself as claude', () => {
    const root = wrapperRoot()
    const link = join(root.home, 'selflink')
    symlinkSync(WRAPPER_BIN, link)
    writeFileSync(join(root.home, 'claude-path'), `${link}\n`)
    const r = runWrapper(root, ['-p', 'x'])
    expect(r.code).toBe(127)
    expect(r.out).toBe('')
    expect(r.err).toContain('resolves to the scherff wrapper itself')
  })

  test('a PATH fallback that is the wrapper is refused too', () => {
    const root = wrapperRoot()
    writeFileSync(join(root.home, 'claude-path'), '/nonexistent/claude\n')
    const dir = tempDir()
    symlinkSync(WRAPPER_BIN, join(dir, 'claude'))
    const r = runWrapper(root, ['-p', 'x'], { PATH: dir })
    expect(r.code).toBe(127)
    expect(r.err).toContain('resolves to the scherff wrapper itself')
  })
})

describe('tag handling', () => {
  test('strips SCHERFF_TAG on the non-bridged path, keeps a launcher tag when bridging and replaces a bare inherited tag', () => {
    const root = wrapperRoot()
    const run = (args: string[], launched?: string) =>
      runWrapper(root, args, { SCHERFF_TAG: 'parent', ...(launched === undefined ? {} : { SCHERFF_LAUNCHED: launched }) }).out
    expect(run(['-p', 'x'], '1')).toContain('TAG=unset')
    expect(run(['mcp', 'list'], '1')).toContain('TAG=unset')
    expect(run([], '1')).toContain('TAG=parent ')
    expect(run([])).toMatch(/TAG=[0-9a-f-]{36} /)
  })
})

describe('launch file', () => {
  test('env and argv come from the private launch file, the process env is dropped and the file is consumed', () => {
    const root = wrapperRoot()
    const file = join(root.home, 'launch-1.json')
    const env = { PATH: process.env.PATH ?? '', HOME: root.userHome, SCHERFF_DIR: root.home, FOO: 'bar;baz' }
    writeFileSync(file, JSON.stringify({ env, argv: ['-p', 'a;b'] }), { mode: 0o600 })
    const r = runWrapper(root, ['--ignored'], { SCHERFF_LAUNCH_FILE: file, LEAK: '1' })
    expect(r.code).toBe(0)
    expect(r.out).toContain('FOO=bar;baz LEAK=unset ARGS=-p a;b')
    expect(existsSync(file)).toBe(false)
  })
})

describe('what the wrapper leaves behind', () => {
  test('nothing is written to the user home and the scherff directory only gains its state', () => {
    const root = wrapperRoot([{ id: 'w1', email: 'w@x' }])
    const before = readdirSync(root.home).sort()
    runWrapper(root, ['--account=2', '-n', 'x'])
    runWrapper(root, ['-p', 'x'])
    for (const name of ['.claude', '.claude.json', '.scherff']) expect(existsSync(join(root.userHome, name))).toBe(false)
    expect(readdirSync(root.home).sort()).toEqual([...before, 'hook-token', 'state.json'].sort())
    expect(statSync(join(root.home, 'agent.json')).mode & 0o777).toBe(0o600)
  })
})

describe('bin', () => {
  test('is executable with a bun shebang so the launcher can run it directly', () => {
    expect(statSync(WRAPPER_BIN).mode & 0o111).not.toBe(0)
    expect(readFileSync(WRAPPER_BIN, 'utf8').split('\n')[0]).toBe('#!/usr/bin/env -S bun --no-env-file')
    const root = wrapperRoot()
    const run = Bun.spawnSync([WRAPPER_BIN, '-p', 'direct'], {
      env: { PATH: process.env.PATH ?? '', HOME: root.userHome, SCHERFF_DIR: root.home },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    expect(run.stdout.toString()).toContain('ARGS=-p direct')
  })
})

describe('hooks reach a session started by the wrapper', () => {
  test('the settings given to claude run the hook script, which delivers the event to the agent of that home', async () => {
    const root = wrapperRoot()
    const argvFile = join(root.home, 'argv.txt')
    const run = runWrapper(root, ['-n', 'x'], { ARGV_OUT: argvFile })
    const tag = /TAG=([0-9a-f-]{36}) /.exec(run.out)?.[1] ?? ''
    expect(tag).not.toBe('')
    const argv = readFileSync(argvFile, 'utf8').split('\n')
    const settings = JSON.parse(argv[argv.indexOf('--settings') + 1] ?? '') as { hooks: Record<string, { hooks: { command: string }[] }[]> }
    const command = settings.hooks.UserPromptSubmit?.[0]?.hooks[0]?.command ?? ''
    const seen: HookEvent[] = []
    const table = new SessionTable({ state: tempState(), projectsDir: join(tempDir(), 'p') })
    const api = await startLocalApi({
      socketPath: localEndpoint(root.home).socketPath,
      table,
      hookToken: hookToken(root.home),
      events: {
        onHook: (ev) => {
          seen.push(ev)
          return Promise.resolve(undefined)
        },
        onPermissionRequest: () => undefined,
        onBridgeChange: () => undefined,
        onSync: () => Promise.resolve({}),
      },
    })
    const bridge = await openBridge(localEndpoint(root.home), tag, process.pid)
    try {
      await waitFor(() => table.get(tag) !== undefined)
      const proc = Bun.spawn(['sh', '-c', command], {
        env: { PATH: process.env.PATH ?? '', HOME: root.userHome, SCHERFF_TAG: tag, SCHERFF_DIR: root.home },
        stdin: new TextEncoder().encode(JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's1', cwd: '/x', prompt: 'hi' })),
        stdout: 'pipe',
        stderr: 'pipe',
      })
      expect(await proc.exited).toBe(0)
    } finally {
      bridge.ws.close()
      api.stop()
    }
    expect(seen.map((e) => [e.tag, e.hook_event_name, e.session_id])).toEqual([[tag, 'UserPromptSubmit', 's1']])
  })
})
