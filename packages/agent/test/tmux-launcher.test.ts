import { describe, expect, test } from 'bun:test'
import { Launcher, READY_NEEDLE, cleanName, sessionName } from '../src/index'
import { argv, execOf, instant, rejection, stepClock } from './support/exec'
import { TAG, setup } from './support/launcher'

describe('launcher', () => {
  test('builds tmux argv for a new named session', async () => {
    const { launcher, calls } = setup([READY_NEEDLE])
    await launcher.startNew('/x/demo', 'feat')
    expect(calls[0]).toEqual([
      'tmux',
      'new-session',
      '-d',
      '-x',
      '200',
      '-y',
      '50',
      '-s',
      'scherff-abcd1234',
      '-c',
      '/x/demo',
      '-e',
      `SCHERFF_TAG=${TAG}`,
      '-e',
      'SCHERFF_LAUNCHED=1',
      '-e',
      'SCHERFF_DIR=/h/scherff',
      '/w/claude-scherff',
      '-n',
      'feat',
    ])
  })

  test('adds the model after the name and leaves the command alone without one', async () => {
    const { launcher, calls } = setup([READY_NEEDLE])
    await launcher.startNew('/x/demo', 'feat', undefined, { id: 'm1' })
    expect(calls[0]?.slice(-5)).toEqual(['/w/claude-scherff', '-n', 'feat', '--model', 'm1'])
    const plain = setup([READY_NEEDLE])
    await plain.launcher.startNew('/x/demo', 'feat')
    expect(plain.calls[0]?.slice(-3)).toEqual(['/w/claude-scherff', '-n', 'feat'])
  })

  test('passes the login shell PATH to tmux when configured', async () => {
    const { launcher, calls } = setup([READY_NEEDLE], undefined, '/opt/homebrew/bin:/usr/bin:/bin')
    await launcher.startNew('/x/demo')
    expect(calls[0]).toEqual([
      'tmux',
      'new-session',
      '-d',
      '-x',
      '200',
      '-y',
      '50',
      '-s',
      'scherff-abcd1234',
      '-c',
      '/x/demo',
      '-e',
      'PATH=/opt/homebrew/bin:/usr/bin:/bin',
      '-e',
      `SCHERFF_TAG=${TAG}`,
      '-e',
      'SCHERFF_LAUNCHED=1',
      '-e',
      'SCHERFF_DIR=/h/scherff',
      '/w/claude-scherff',
    ])
  })

  test('fails fast when the tmux session is gone instead of polling until the timeout', async () => {
    const calls: string[][] = []
    const clock = stepClock()
    const launcher = new Launcher(
      execOf((cmd) => {
        calls.push(cmd)
        if (cmd[1] === 'capture-pane') return { code: 1, out: "can't find session" }
        return { code: 0, out: '' }
      }),
      '/w/claude-scherff',
      { sleep: clock.sleep, now: clock.now, newId: () => TAG },
    )
    expect(await rejection(launcher.startNew('/x/demo'))).toContain('exited before it became ready')
    expect(calls.filter((c) => c[1] === 'capture-pane').length).toBe(1)
    expect(clock.time()).toBe(0)
  })

  test('isHosted only counts a bridge running under the launcher pane, never a terminal in another window', async () => {
    const calls: string[][] = []
    const parents: Record<string, string> = { '502': '501', '501': '500', '601': '600', '600': '1' }
    let listed = 0
    const launcher = new Launcher(
      execOf((cmd) => {
        calls.push(cmd)
        if (cmd[1] === 'list-panes') return { code: listed, out: '500 "/w/claude-scherff" "--resume" "x"\n600 \n' }
        const parent = parents[cmd[4] ?? '']
        if (cmd[0] === 'ps') return parent ? { code: 0, out: ` ${parent}\n` } : { code: 1, out: '' }
        return { code: 0, out: '' }
      }),
      '/w/claude-scherff',
    )
    expect(await launcher.isHosted('abcd1234-ffff', 502)).toBe(true)
    expect(calls[0]).toEqual(['tmux', 'list-panes', '-s', '-t', '=scherff-abcd1234', '-F', '#{pane_pid} #{pane_start_command}'])
    expect(await launcher.isHosted('abcd1234-ffff', 601)).toBe(false)
    expect(await launcher.isHosted('abcd1234-ffff', 600)).toBe(false)
    expect(await launcher.isHosted('abcd1234-ffff', undefined)).toBe(false)
    listed = 1
    expect(await launcher.isHosted('abcd1234-ffff', 502)).toBe(false)
  })

  test('stopIfDetached kills the session only when nobody is attached', async () => {
    const calls: string[][] = []
    let out = '0\n'
    let code = 0
    const launcher = new Launcher(
      execOf((cmd) => {
        calls.push(cmd)
        return { code, out: cmd[1] === 'display-message' ? out : '' }
      }),
      '/w/claude-scherff',
    )
    expect(await launcher.stopIfDetached('abcd1234-ffff')).toBe(true)
    expect(calls).toEqual([
      ['tmux', 'display-message', '-p', '-t', '=scherff-abcd1234:', '#{session_attached}'],
      ['tmux', 'kill-session', '-t', '=scherff-abcd1234'],
    ])
    calls.length = 0
    out = '1\n'
    expect(await launcher.stopIfDetached('abcd1234-ffff')).toBe(false)
    expect(calls.map((c) => c[1])).toEqual(['display-message'])
    calls.length = 0
    out = ''
    expect(await launcher.stopIfDetached('abcd1234-ffff')).toBe(false)
    code = 1
    out = '0\n'
    expect(await launcher.stopIfDetached('abcd1234-ffff')).toBe(false)
    expect(calls.map((c) => c[1])).toEqual(['display-message', 'display-message'])
  })

  test('isDetached is true only for an existing scherff session nobody is attached to', async () => {
    const calls: string[][] = []
    let out = '0\n'
    let code = 0
    const launcher = new Launcher(
      execOf((cmd) => {
        calls.push(cmd)
        return { code, out }
      }),
      '/w/claude-scherff',
    )
    expect(await launcher.isDetached('abcd1234-ffff')).toBe(true)
    expect(calls).toEqual([['tmux', 'display-message', '-p', '-t', '=scherff-abcd1234:', '#{session_attached}']])
    out = '1\n'
    expect(await launcher.isDetached('abcd1234-ffff')).toBe(false)
    out = ''
    expect(await launcher.isDetached('abcd1234-ffff')).toBe(false)
    out = '0\n'
    code = 1
    expect(await launcher.isDetached('abcd1234-ffff')).toBe(false)
    expect(calls).toHaveLength(4)
  })

  test('close kills the scherff tmux session that holds the pane', async () => {
    const calls: string[][] = []
    let name = 'scherff-abcd1234\n'
    const launcher = new Launcher(
      execOf((cmd) => {
        calls.push(cmd)
        return cmd[1] === 'display-message' ? { code: 0, out: name } : { code: 0, out: '' }
      }),
      '/w/claude-scherff',
    )
    expect(await launcher.close('abcd1234-ffff', '%12')).toBe(true)
    expect(calls).toEqual([
      ['tmux', 'display-message', '-p', '-t', '%12', '#{session_name}'],
      ['tmux', 'kill-session', '-t', '=scherff-abcd1234'],
    ])
    calls.length = 0
    name = 'scherff-term9999\n'
    expect(await launcher.close('abcd1234-ffff', '%13')).toBe(true)
    expect(calls[1]).toEqual(['tmux', 'kill-session', '-t', '=scherff-term9999'])
  })

  test('close never kills a tmux session that is not a scherff one', async () => {
    const calls: string[][] = []
    let name = 'work\n'
    let code = 0
    const launcher = new Launcher(
      execOf((cmd) => {
        calls.push(cmd)
        return cmd[1] === 'display-message' ? { code, out: name } : { code: 0, out: '' }
      }),
      '/w/claude-scherff',
    )
    expect(await launcher.close('abcd1234-ffff', '%12')).toBe(false)
    name = 'my-scherff-x\n'
    expect(await launcher.close('abcd1234-ffff', '%12')).toBe(false)
    name = ''
    expect(await launcher.close('abcd1234-ffff', '%12')).toBe(false)
    code = 1
    name = 'scherff-abcd1234\n'
    expect(await launcher.close('abcd1234-ffff', '%12')).toBe(false)
    expect(calls.map((c) => c[1])).toEqual(['display-message', 'display-message', 'display-message', 'display-message'])
  })

  test('close without a pane kills the session named after the tag', async () => {
    const calls: string[][] = []
    let code = 0
    const launcher = new Launcher(
      execOf((cmd) => {
        calls.push(cmd)
        return { code, out: '' }
      }),
      '/w/claude-scherff',
    )
    expect(await launcher.close('abcd1234-ffff')).toBe(true)
    expect(calls).toEqual([['tmux', 'kill-session', '-t', '=scherff-abcd1234']])
    code = 1
    expect(await launcher.close('abcd1234-ffff')).toBe(false)
  })

  test('stop kills the exact scherff tmux session of a tag', async () => {
    const calls: string[][] = []
    let code = 0
    const launcher = new Launcher(
      execOf((cmd) => {
        calls.push(cmd)
        return { code, out: '' }
      }),
      '/w/claude-scherff',
    )
    await launcher.stop('abcd1234-ffff')
    expect(calls).toEqual([['tmux', 'kill-session', '-t', '=scherff-abcd1234']])
    code = 1
    expect(await rejection(launcher.stop('abcd1234-ffff'))).toContain('kill-session failed')
  })

  test('a launch that fails while waiting for the dialogs forgets its expected entry', async () => {
    const launcher = new Launcher(
      execOf((cmd) => (cmd[1] === 'capture-pane' ? { code: 1, out: '' } : { code: 0, out: '' })),
      '/w/claude-scherff',
      { sleep: instant, newId: () => TAG },
    )
    expect(await rejection(launcher.resume('/x/demo', 'sess-1', 'h2'))).toContain('exited before it became ready')
    expect(launcher.expected.size).toBe(0)
    const clock = stepClock()
    const slow = new Launcher(
      execOf(() => ({ code: 0, out: '' })),
      '/w/claude-scherff',
      { sleep: clock.sleep, now: clock.now, newId: () => TAG },
    )
    expect(await rejection(slow.startNew('/x/demo'))).toContain('did not become ready')
    expect(slow.expected.size).toBe(0)
  })

  test('throws when tmux cannot create the session', async () => {
    const launcher = new Launcher(
      execOf(() => ({ code: 1, out: 'boom' })),
      '/w',
      { sleep: instant },
    )
    expect(await rejection(launcher.startNew('/x'))).toContain('boom')
    expect(launcher.expected.size).toBe(0)
  })

  test('remembers the tag it launched', async () => {
    const { launcher } = setup([READY_NEEDLE])
    await launcher.startNew('/x/demo')
    expect([...launcher.expected.keys()]).toEqual([TAG])
  })

  test('remembers the resumed sessionId and the cleaned name for the launched tag', async () => {
    const { launcher } = setup([READY_NEEDLE])
    await launcher.resume('/x/demo', 'sess-1')
    expect(launcher.expected.get(TAG)).toEqual({ sessionId: 'sess-1' })
    const named = setup([READY_NEEDLE])
    await named.launcher.startNew('/x/demo', '  my feature ')
    expect(named.launcher.expected.get(TAG)).toEqual({ name: 'my feature' })
  })

  test('sanitizes the session name into one argv element', async () => {
    const { launcher, calls } = setup([READY_NEEDLE])
    await launcher.startNew('/x/demo', 'a; rm -rf ~\n')
    expect(argv(calls).slice(-2)).toEqual(['-n', 'a; rm -rf ~'])
    const long = setup([READY_NEEDLE])
    await long.launcher.startNew('/x', 'y'.repeat(100))
    expect(argv(long.calls).at(-1)?.length).toBe(40)
    const empty = setup([READY_NEEDLE])
    await empty.launcher.startNew('/x', ' \n\t ')
    expect(empty.calls[0]).not.toContain('-n')
  })

  test('strips leading dashes so the name cannot become a flag', async () => {
    expect(cleanName('-foo')).toBe('foo')
    expect(cleanName('--resume x')).toBe('resume x')
    expect(cleanName(' - bar')).toBe('bar')
    expect(cleanName('---')).toBeUndefined()
    expect(cleanName('a-b')).toBe('a-b')
    const { launcher, calls } = setup([READY_NEEDLE])
    await launcher.startNew('/x/demo', '---')
    expect(calls[0]).not.toContain('-n')
  })

  test('default tag is a fresh uuid per launch', async () => {
    const calls: string[][] = []
    const launcher = new Launcher(
      execOf((cmd) => {
        calls.push(cmd)
        return { code: 0, out: READY_NEEDLE }
      }),
      '/w',
      { sleep: instant },
    )
    await launcher.startNew('/x')
    await launcher.startNew('/x')
    const tags = calls.filter((c) => c[1] === 'new-session').map((c) => (c[c.indexOf('-e') + 1] ?? '').replace('SCHERFF_TAG=', ''))
    const [firstTag = '', secondTag = ''] = tags
    expect(firstTag).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(secondTag).not.toBe(firstTag)
    expect(argv(calls)[argv(calls).indexOf('-s') + 1]).toBe(`scherff-${firstTag.slice(0, 8)}`)
  })
})

describe('launcher session prefix', () => {
  test('names the session with the configured prefix and closes only sessions of that prefix', async () => {
    const calls: string[][] = []
    const launcher = new Launcher(
      execOf((cmd) => {
        calls.push(cmd)
        if (cmd[1] === 'display-message') return { code: 0, out: 'scherff-abcd1234\n' }
        return { code: 0, out: READY_NEEDLE }
      }),
      '/w/claude-scherff',
      { newId: () => TAG, sleep: instant, prefix: 'box-' },
    )
    await launcher.startNew('/x/demo')
    expect(calls[0]).toContain('box-abcd1234')
    expect(sessionName('box-', TAG)).toBe('box-abcd1234')
    expect(await launcher.close(TAG, '%1')).toBe(false)
    expect(calls.some((c) => c[1] === 'kill-session')).toBe(false)
    expect(await launcher.close(TAG)).toBe(true)
    expect(calls.at(-1)).toEqual(['tmux', 'kill-session', '-t', '=box-abcd1234'])
  })
})
