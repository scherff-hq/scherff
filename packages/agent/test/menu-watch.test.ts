import { describe, expect, test } from 'bun:test'
import type { HookEvent, SessionInfo } from '@scherff/protocol'
import { MenuWatch } from '../src/tmux/menu-watch'

const RULE = '─'.repeat(40)
const MENU = `${RULE}\nTeach auto mode?\n\n  1. Yes\n❯ 2. No\n\nenter to confirm · esc to cancel`
const session = (over: Partial<SessionInfo> = {}): SessionInfo => ({
  tag: 't1',
  provider: 'claude',
  sessionId: 'sid-1',
  cwd: '/x/demo',
  status: 'idle',
  connected: true,
  lastSeen: 1,
  pane: '%1',
  ...over,
})

function rig(sessions: SessionInfo[], hosted: boolean | (() => boolean) = true, isOurs: (pane: string) => boolean = () => false) {
  const screen = { out: 'prompt' }
  const hooks: HookEvent[] = []
  const errors: unknown[] = []
  const keys: string[] = []
  const watch = new MenuWatch({
    exec: (cmd) => {
      if (cmd[1] === 'send-keys') keys.push(cmd.at(-1) ?? '')
      return Promise.resolve({ code: 0, out: screen.out })
    },
    isHosted: () => Promise.resolve(typeof hosted === 'function' ? hosted() : hosted),
    sessions: () => sessions,
    isOurs,
    hook: (event) => {
      hooks.push(event)
      return Promise.resolve({})
    },
    onError: (e) => errors.push(e),
  })
  return { watch, screen, hooks, errors, keys }
}

describe('menu watch', () => {
  test('a menu Scherff opened itself is not forwarded', async () => {
    const r = rig([session()], true, (pane) => pane === '%1')
    r.screen.out = MENU
    await r.watch.tick()
    expect(r.hooks).toEqual([])
  })

  test('forwards a new menu once as a question and closes it when the menu is gone', async () => {
    const r = rig([session()])
    await r.watch.tick()
    expect(r.hooks).toEqual([])
    r.screen.out = MENU
    await r.watch.tick()
    await r.watch.tick()
    expect(r.hooks).toHaveLength(1)
    expect(r.hooks[0]).toMatchObject({
      tag: 't1',
      hook_event_name: 'PreToolUse',
      tool_name: 'AskUserQuestion',
      session_id: 'sid-1',
      tool_input: {
        questions: [
          {
            question: 'Teach auto mode?',
            multiSelect: false,
            options: [
              { label: 'Yes', preview: '' },
              { label: 'No', preview: '' },
            ],
          },
        ],
      },
    })
    r.screen.out = 'prompt'
    await r.watch.tick()
    expect(r.hooks.map((h) => h.hook_event_name)).toEqual(['PreToolUse', 'PostToolUse'])
  })

  test('skips sessions that are disconnected or have no pane and reports failures', async () => {
    const r = rig([session({ connected: false }), session({ tag: 't2', pane: undefined })])
    r.screen.out = MENU
    await r.watch.tick()
    expect(r.hooks).toEqual([])
    expect(r.errors).toEqual([])
  })
})

describe('another-account screen after the first message', () => {
  const OPTIONS = ['Exit Claude Code', 'Change login', 'Copy to a@b.c and continue']
  const account = (at: number) =>
    [
      '❯ an earlier prompt',
      '← scherff: hello',
      '─'.repeat(40),
      '  This session belongs to another account',
      '',
      '  Started as    another account',
      '  Logged in as  a@b.c',
      '',
      ...OPTIONS.map((label, i) => `${i === at ? '❯' : ' '} ${label}`),
      '',
      '  enter to confirm · esc to exit',
      '',
    ].join('\n')

  test('moves to the copy option and confirms it without asking in the panel', async () => {
    const r = rig([session()])
    for (const at of [0, 1, 2]) {
      r.screen.out = account(at)
      await r.watch.tick()
    }
    r.screen.out = 'prompt'
    await r.watch.tick()
    expect(r.keys).toEqual(['Down', 'Down', 'Enter'])
    expect(r.hooks).toEqual([])
  })

  const copy = (at: number) =>
    [
      '← scherff: Which word did I ask you to remember? Reply with only the w…',
      '▔'.repeat(40),
      '  Copy this session to a@b.c?',
      '',
      '  Continuing this conversation in a new account shares its history, including the files that Claude read, with that account.',
      '',
      ...['Continue    ', 'Go Back                                 '].map((label, i) => `  ${i === at ? '❯' : ' '} ${label}`),
      '',
      '  enter to confirm · esc to cancel',
      '',
    ].join('\n')

  test('goes on through the copy confirmation that follows, whose cursor starts on go back', async () => {
    const r = rig([session()])
    for (const screen of [account(2), copy(1), copy(0), copy(0), 'prompt']) {
      r.screen.out = screen
      await r.watch.tick()
    }
    expect(r.keys).toEqual(['Enter', 'Up', 'Enter'])
    expect(r.hooks).toEqual([])
  })

  test('leaves the copy confirmation of a session the agent did not launch alone', async () => {
    const r = rig([session()], false)
    r.screen.out = copy(1)
    await r.watch.tick()
    expect(r.keys).toEqual([])
  })

  test('confirms once while the screen stays up and again when it comes back', async () => {
    const r = rig([session()])
    r.screen.out = account(2)
    await r.watch.tick()
    await r.watch.tick()
    expect(r.keys).toEqual(['Enter'])
    r.screen.out = 'prompt'
    await r.watch.tick()
    r.screen.out = account(2)
    await r.watch.tick()
    expect(r.keys).toEqual(['Enter', 'Enter'])
  })

  test('presses nothing when the screen is gone by the time the session is known to be hosted', async () => {
    const r = rig([session()], () => {
      r.screen.out = MENU
      return true
    })
    r.screen.out = account(2)
    await r.watch.tick()
    expect(r.keys).toEqual([])
  })

  test('leaves a session the agent did not launch to the person at the terminal', async () => {
    const r = rig([session()], false)
    r.screen.out = account(0)
    await r.watch.tick()
    expect(r.keys).toEqual([])
  })

  test('ignores the same text once it is only conversation history', async () => {
    const r = rig([session()])
    r.screen.out = `${account(0)}\n❯ next prompt\n  ? for shortcuts`
    await r.watch.tick()
    expect(r.keys).toEqual([])
  })
})
