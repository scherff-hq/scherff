import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { readLaunchFile, runTmuxPlan, tmuxKill, tmuxPlan, WRAPPED_ENV, writeLaunchFile } from '../src/index'
import { cleanupDirs, shortDir } from './support/sessions'

afterEach(cleanupDirs)

describe('tmuxPlan', () => {
  const o = {
    tty: true,
    tmux: '/usr/bin/tmux',
    self: ['/bun', '--no-env-file', '/w'],
    cwd: '/proj',
    id: 'abcdef12',
    launchFile: '/d/launch-abcdef12.json',
    prefix: 'scherff-',
  }

  test('wraps a terminal launch in a tmux session without env or argv on the command line', () => {
    expect(tmuxPlan(['--model', 'x'], { A: '1' }, o)).toEqual([
      [
        '/usr/bin/tmux',
        'new-session',
        '-d',
        '-s',
        'scherff-abcdef12',
        '-c',
        '/proj',
        '-e',
        'SCHERFF_LAUNCH_FILE=/d/launch-abcdef12.json',
        '-e',
        'SCHERFF_WRAPPED=1',
        '/bun',
        '--no-env-file',
        '/w',
      ],
      ['/usr/bin/tmux', 'attach-session', '-t', '=scherff-abcdef12', ';', 'set-option', '-t', '=scherff-abcdef12:', 'destroy-unattached', 'on'],
    ])
    expect(WRAPPED_ENV).toBe('SCHERFF_WRAPPED')
  })

  test('the session name uses the configured prefix', () => {
    const plan = tmuxPlan([], {}, { ...o, prefix: 'work-' })
    expect(plan?.[0]?.[4]).toBe('work-abcdef12')
    expect(tmuxKill('/usr/bin/tmux', 'work-', 'abcdef12')).toEqual(['/usr/bin/tmux', 'kill-session', '-t', '=work-abcdef12'])
  })

  test('never leaks env values or argv and has only the standalone separator ending in a semicolon', () => {
    const plan = tmuxPlan(['--model', 'x;'], { SECRET: 'tok;', PC: 'echo hi;' }, o)
    const all = (plan ?? []).flat()
    expect(all.length).toBeGreaterThan(0)
    expect(all.some((a) => a.includes('tok') || a.includes('echo hi') || a === 'x;' || a === '--model')).toBe(false)
    expect(all.filter((a) => a.endsWith(';'))).toEqual([';'])
  })

  test('runs directly when already inside tmux, wrapped, launched, no tty, non-bridge or no tmux', () => {
    expect(tmuxPlan([], { TMUX: '/s' }, o)).toBeUndefined()
    expect(tmuxPlan([], { [WRAPPED_ENV]: '1' }, o)).toBeUndefined()
    expect(tmuxPlan([], { SCHERFF_LAUNCHED: '1' }, o)).toBeUndefined()
    expect(tmuxPlan([], {}, { ...o, tty: false })).toBeUndefined()
    expect(tmuxPlan(['-p', 'hi'], {}, o)).toBeUndefined()
    expect(tmuxPlan([], {}, { ...o, tmux: undefined })).toBeUndefined()
  })
})

describe('runTmuxPlan', () => {
  const create = ['/usr/bin/tmux', 'new-session', '-d']
  const attach = ['/usr/bin/tmux', 'attach-session']
  const kill = tmuxKill('/usr/bin/tmux', 'scherff-', 'abcdef12')
  const run = (codes: number[]) => {
    const ran: string[][] = []
    const code = runTmuxPlan([create, attach], kill, (cmd) => {
      ran.push(cmd)
      return codes[ran.length - 1] ?? 0
    })
    return { code, ran }
  }

  test('kill command targets the exact wrapper session', () => {
    expect(kill).toEqual(['/usr/bin/tmux', 'kill-session', '-t', '=scherff-abcdef12'])
  })

  test('a failed attach kills the session it created and keeps the attach exit code', () => {
    expect(run([0, 1])).toEqual({ code: 1, ran: [create, attach, kill] })
  })

  test('a clean attach kills nothing', () => {
    expect(run([0, 0])).toEqual({ code: 0, ran: [create, attach] })
  })

  test('a failed create stops without attaching or killing', () => {
    expect(run([1])).toEqual({ code: 1, ran: [create] })
  })
})

describe('launch file', () => {
  const tmp = () => join(shortDir(), 'launch-1.json')

  test('round-trips env and argv with semicolons and newlines, mode 0600, read deletes it', () => {
    const p = tmp()
    writeLaunchFile(p, { A: 'x;', B: 'l1\nl2', C: undefined }, ['--x', 'a;', 'b\nc'])
    expect(statSync(p).mode & 0o777).toBe(0o600)
    expect(readLaunchFile(p)).toEqual({ env: { A: 'x;', B: 'l1\nl2' }, argv: ['--x', 'a;', 'b\nc'] })
    expect(existsSync(p)).toBe(false)
  })

  test('refuses to overwrite an existing launch file', () => {
    const p = tmp()
    writeLaunchFile(p, {}, [])
    expect(() => {
      writeLaunchFile(p, {}, [])
    }).toThrow()
  })
})
