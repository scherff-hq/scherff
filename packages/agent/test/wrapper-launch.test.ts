import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildLaunch, HOOK_EVENTS, launchedTag, setLocale, type SessionWiring } from '../src/index'
import { cleanupDirs, shortDir } from './support/sessions'
import { defaultAccount as def, workAccount as work } from './support/wrapper'

beforeEach(() => {
  setLocale('en')
})
afterEach(cleanupDirs)

const wiring: SessionWiring = {
  bun: '/opt/bin/bun',
  hookPath: '/opt/scherff/bin/scherff-hook.ts',
  hookToken: 'tok-1',
  bridgePath: '/opt/scherff/bin/scherff-bridge.ts',
}
const base = { PATH: '/bin', CLAUDE_CONFIG_DIR: '/inherited', SCHERFF_TAG: undefined }

interface Parsed {
  mcp: { mcpServers: { scherff: { command: string; args: string[] } } }
  settings: { hooks: Record<string, { matcher?: string; hooks: { type: string; command: string; timeout?: number }[] }[]> }
  rest: string[]
}

function parse(args: string[]): Parsed {
  expect(args.slice(0, 1)).toEqual(['--mcp-config'])
  expect(args[2]).toBe('--settings')
  expect(args.slice(4, 6)).toEqual(['--dangerously-load-development-channels', 'server:scherff'])
  return { mcp: JSON.parse(args[1] ?? '') as Parsed['mcp'], settings: JSON.parse(args[3] ?? '') as Parsed['settings'], rest: args.slice(6) }
}

describe('buildLaunch', () => {
  test('default account bridged: inline bridge and hook configuration plus the original argv, CLAUDE_CONFIG_DIR removed', () => {
    const r = buildLaunch(['-n', 'x'], def, base, wiring, () => 'T')
    const parsed = parse(r.args)
    expect(parsed.mcp).toEqual({ mcpServers: { scherff: { command: '/opt/bin/bun', args: ['--no-env-file', '/opt/scherff/bin/scherff-bridge.ts'] } } })
    expect(parsed.rest).toEqual(['-n', 'x'])
    expect('CLAUDE_CONFIG_DIR' in r.env).toBe(false)
    expect(r.env.SCHERFF_TAG).toBe('T')
    expect(r.env.SCHERFF_ARGS).toBe('["-n","x"]')
    expect(r.env.PATH).toBe('/bin')
  })

  test('every hook event runs the hook script with exec so the hook parent stays claude', () => {
    const { settings } = parse(buildLaunch([], def, base, wiring, () => 'T').args)
    expect(Object.keys(settings.hooks).sort()).toEqual([...HOOK_EVENTS].sort())
    expect(HOOK_EVENTS).toContain('StopFailure')
    for (const event of HOOK_EVENTS) {
      const entry = settings.hooks[event]?.[0]
      expect(entry?.hooks).toEqual([
        {
          type: 'command',
          command: "exec '/opt/bin/bun' --no-env-file '/opt/scherff/bin/scherff-hook.ts' 'tok-1'",
          ...(event === 'PreToolUse' ? { timeout: 600 } : {}),
        },
      ])
      expect(entry?.matcher).toBe(event === 'PreToolUse' ? '*' : undefined)
    }
  })

  test('hook paths with spaces and quotes stay one shell word each', () => {
    const odd = { ...wiring, bun: '/opt/my bun/bun', hookPath: "/opt/it's/hook.ts" }
    const { settings } = parse(buildLaunch([], def, base, odd, () => 'T').args)
    expect(settings.hooks.Stop?.[0]?.hooks[0]?.command).toBe(`exec '/opt/my bun/bun' --no-env-file '/opt/it'\\''s/hook.ts' 'tok-1'`)
  })

  test('other account sets CLAUDE_CONFIG_DIR and keeps a launcher tag, but not a bare inherited one', () => {
    const r = buildLaunch([], work, { ...base, SCHERFF_TAG: 'parent', SCHERFF_LAUNCHED: '1' }, wiring, () => 'T')
    expect(r.env.CLAUDE_CONFIG_DIR).toBe('/s/accounts/w1')
    expect(r.env.SCHERFF_TAG).toBe('parent')
    expect('SCHERFF_LAUNCHED' in r.env).toBe(false)
    expect(buildLaunch([], work, { ...base, SCHERFF_TAG: 'parent' }, wiring, () => 'T').env.SCHERFF_TAG).toBe('T')
  })

  test('launchedTag needs both the tag and the launcher marker', () => {
    expect(launchedTag({ SCHERFF_TAG: 'x', SCHERFF_LAUNCHED: '1' })).toBe('x')
    expect(launchedTag({ SCHERFF_TAG: 'x' })).toBeUndefined()
    expect(launchedTag({ SCHERFF_LAUNCHED: '1' })).toBeUndefined()
  })

  test('user --mcp-config and --strict-mcp-config coexist with ours', () => {
    const r = buildLaunch(['--mcp-config', 'x.json', '--strict-mcp-config'], def, base, wiring, () => 'T')
    expect(parse(r.args).rest).toEqual(['--mcp-config', 'x.json', '--strict-mcp-config'])
  })

  test('non-bridged keeps argv, strips tag, applies account env and adds no configuration', () => {
    const r = buildLaunch(['-p', 'hi'], work, { ...base, SCHERFF_TAG: 'parent' }, wiring, () => 'T')
    expect(r.args).toEqual(['-p', 'hi'])
    expect('SCHERFF_TAG' in r.env).toBe(false)
    expect(r.env.CLAUDE_CONFIG_DIR).toBe('/s/accounts/w1')
    expect('CLAUDE_CONFIG_DIR' in buildLaunch(['mcp', 'list'], def, base, wiring, () => 'T').env).toBe(false)
  })
})

describe('user --settings', () => {
  const mine = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] }, theme: 'dark' }

  test('inline JSON is merged: user hooks stay, ours are added, one --settings reaches claude', () => {
    const r = buildLaunch(['--settings', JSON.stringify(mine), '-n', 'x'], def, base, wiring, () => 'T')
    const { settings, rest } = parse(r.args)
    expect(rest).toEqual(['-n', 'x'])
    expect(r.args.filter((a) => a === '--settings')).toHaveLength(1)
    expect(settings.hooks.Stop?.map((e) => e.hooks[0]?.command)).toEqual([
      'echo mine',
      "exec '/opt/bin/bun' --no-env-file '/opt/scherff/bin/scherff-hook.ts' 'tok-1'",
    ])
    expect((settings as unknown as { theme: string }).theme).toBe('dark')
    expect(r.env.SCHERFF_ARGS).toBe(JSON.stringify(['--settings', JSON.stringify(mine), '-n', 'x']))
  })

  test('the = form and a settings file are merged the same way', () => {
    const file = join(shortDir(), 'mine.json')
    writeFileSync(file, JSON.stringify(mine))
    for (const argv of [[`--settings=${JSON.stringify(mine)}`], ['--settings', file]]) {
      const { settings, rest } = parse(buildLaunch(argv, def, base, wiring, () => 'T').args)
      expect(rest).toEqual([])
      expect(settings.hooks.Stop).toHaveLength(2)
    }
  })

  test('an unreadable settings value stops the launch instead of dropping it', () => {
    expect(() => buildLaunch(['--settings', '/nonexistent/s.json'], def, base, wiring, () => 'T')).toThrow(
      'scherff: could not read --settings value /nonexistent/s.json',
    )
    expect(() => buildLaunch(['--settings', '{bad'], def, base, wiring, () => 'T')).toThrow('could not read --settings')
  })

  test('a --settings after -- is a prompt word and stays', () => {
    const { rest } = parse(buildLaunch(['--', '--settings', 'x'], def, base, wiring, () => 'T').args)
    expect(rest).toEqual(['--', '--settings', 'x'])
  })
})
