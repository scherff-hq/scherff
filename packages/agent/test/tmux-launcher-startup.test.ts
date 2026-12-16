import { describe, expect, test } from 'bun:test'
import { DIALOGS, LOGIN_NEEDLES, NOT_LOGGED_IN, PANE_COLUMNS, PANE_ROWS, READY_NEEDLE } from '../src/index'
import { rejection } from './support/exec'
import { TAG, keys, setup } from './support/launcher'

describe('launcher dialogs', () => {
  test('answers each dialog once with its keys, then stops when ready', async () => {
    const { launcher, calls } = setup([
      '',
      ' ❯ No, exit\n   Yes, I trust this folder',
      '   No, exit\n ❯ Yes, I trust this folder',
      '   No, exit\n ❯ Yes, I trust this folder',
      'Use this MCP server',
      'I am using this for local development',
      READY_NEEDLE,
    ])
    await launcher.startNew('/x/demo')
    expect(keys(calls)).toEqual([['Down'], ['Enter'], ['Up', 'Up', 'Enter'], ['Enter']])
    expect(calls.filter((c) => c[1] === 'capture-pane').length).toBe(7)
    expect(DIALOGS.length).toBe(6)
  })

  test('confirms trust with Enter alone when the cursor already sits on yes', async () => {
    const { launcher, calls } = setup(['   No, exit\n ❯ Yes, I trust this folder\n\n Enter to confirm', READY_NEEDLE])
    await launcher.startNew('/x/demo')
    expect(keys(calls)).toEqual([['Enter']])
  })

  test('picks the browser in the Chrome extension prompt', async () => {
    const chrome = (onYes: boolean) =>
      `  Claude in Chrome extension detected\n\n  ${onYes ? ' ' : '❯'} No, keep browser tools off\n  ${onYes ? '❯' : ' '} Yes, use my browser`
    const { launcher, calls } = setup(['   No, exit\n ❯ Yes, I trust this folder', chrome(false), chrome(true), chrome(true), READY_NEEDLE])
    await launcher.startNew('/x/demo')
    expect(keys(calls)).toEqual([['Enter'], ['Down'], ['Enter']])
  })

  test('stops when the bridge registers', async () => {
    let n = 0
    const seen: string[] = []
    const { launcher, calls } = setup(['nothing'], (tag) => {
      seen.push(tag)
      return ++n > 2
    })
    await launcher.startNew('/x/demo')
    expect(calls.filter((c) => c[1] === 'capture-pane').length).toBe(2)
    expect([...new Set(seen)]).toEqual([TAG])
  })

  test('gives up after 30 seconds with an error', async () => {
    const { launcher, time } = setup(['nothing'])
    expect(await rejection(launcher.startNew('/x/demo'))).toContain('did not become ready')
    expect(time()).toBe(30_000)
  })
})

describe('launcher onboarding screen', () => {
  test('the theme picker of a logged in account that never finished onboarding is accepted with Enter, not treated as logged out', async () => {
    const { launcher, calls } = setup(['Choose the text style that looks best with your terminal', READY_NEEDLE])
    await launcher.startNew('/x/demo', undefined, 'f2730ac7')
    expect(keys(calls)).toEqual([['Enter']])
    expect(calls.some((c) => c[1] === 'kill-session')).toBe(false)
  })
  test('only the login method screen means not logged in', () => {
    expect(LOGIN_NEEDLES).toEqual(['Select login method'])
  })
})

describe('launcher resume under another account', () => {
  const screen = (at: number) => ['Exit Claude Code', 'Change login', 'Copy to a@b.c and continue'].map((l, i) => `${i === at ? ' ❯' : '  '} ${l}`).join('\n')
  const base = 'This session belongs to another account\nStarted as  x\n'
  test('moves down to the copy option and confirms it', async () => {
    const { launcher, calls } = setup([base + screen(0), base + screen(1), base + screen(2), READY_NEEDLE])
    await launcher.resume('/x/demo', 'sid1', 'ab12cd34')
    expect(keys(calls)).toEqual([['Down'], ['Down'], ['Enter']])
  })
  test('looks at the cursor of the screen, not at an earlier prompt above it', async () => {
    const history = '❯ an earlier prompt\n'
    const { launcher, calls } = setup([history + base + screen(1), history + base + screen(2), READY_NEEDLE])
    await launcher.resume('/x/demo', 'sid1', 'ab12cd34')
    expect(keys(calls)).toEqual([['Down'], ['Enter']])
  })
  test('does nothing when the screen never appears', async () => {
    const { launcher, calls } = setup([READY_NEEDLE])
    await launcher.resume('/x/demo', 'sid1', 'ab12cd34')
    expect(keys(calls)).toEqual([])
  })
  test('fails instead of hanging when the screen cannot be answered', async () => {
    const { launcher, time } = setup([base + screen(0)])
    expect(await rejection(launcher.resume('/x/demo', 'sid1', 'ab12cd34'))).toContain('did not become ready')
    expect(time()).toBeGreaterThan(0)
  })
})

describe('launcher login screens', () => {
  for (const screen of LOGIN_NEEDLES) {
    test(`fails fast and kills the session on "${screen}"`, async () => {
      const { launcher, calls, time } = setup([`Welcome\n${screen}\n`])
      expect(await rejection(launcher.startNew('/x/demo', undefined, 'default'))).toContain(NOT_LOGGED_IN)
      expect(keys(calls)).toEqual([])
      expect(calls.at(-1)).toEqual(['tmux', 'kill-session', '-t', '=scherff-abcd1234'])
      expect(launcher.expected.size).toBe(0)
      expect(time()).toBe(0)
    })
  }
})

test('launched sessions get a wide pane so questions are not wrapped away', () => {
  expect([PANE_COLUMNS, PANE_ROWS]).toEqual([200, 50])
})
