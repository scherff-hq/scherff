import { describe, expect, test } from 'bun:test'
import { parseSelectMenu } from '../src/tmux/select-menu'

const RULE = '─'.repeat(60)

const pane = (lines: string[]) => ['scherff: hello', '', RULE, ...lines, RULE, '  ⏵⏵ auto mode on'].join('\n')

describe('select menu', () => {
  test('reads the title and numbered options of a confirm menu', () => {
    const menu = parseSelectMenu(
      pane([
        'Teach auto mode about your environment?',
        '',
        'Auto mode works better when it knows your environment. Takes about a minute.',
        '',
        '  1. Yes',
        '  2. Not now',
        "❯ 3. Don't show again",
        '',
        'enter to confirm · esc to cancel',
      ]),
    )
    expect(menu).toEqual({ question: 'Teach auto mode about your environment?', options: ['Yes', 'Not now', "Don't show again"] })
  })

  test('works for any title and options', () => {
    const menu = parseSelectMenu(pane(['Pick a theme', '', '❯ 1. Dark', '  2. Light', '', 'Enter to confirm · Esc to cancel']))
    expect(menu).toEqual({ question: 'Pick a theme', options: ['Dark', 'Light'] })
  })

  test('ignores screens without the confirm footer or with a single or misnumbered option', () => {
    expect(parseSelectMenu(pane(['Do you want to proceed?', '❯ 1. Yes', '  2. No', 'Esc to cancel · Tab to amend']))).toBeUndefined()
    expect(parseSelectMenu(pane(['Only one?', '❯ 1. Yes', 'enter to confirm · esc to cancel']))).toBeUndefined()
    expect(parseSelectMenu(pane(['Skips?', '❯ 1. Yes', '  3. No', 'enter to confirm · esc to cancel']))).toBeUndefined()
    expect(parseSelectMenu('just a prompt\n> ')).toBeUndefined()
  })

  test('finds the menu above the real bottom box with any number of background task lines', () => {
    const menu = [
      RULE,
      'Teach auto mode about your environment?',
      '',
      'Auto mode works better when it knows your environment. Takes about a minute.',
      '',
      '  1. Yes',
      '  2. Not now',
      "❯ 3. Don't show again",
      '',
      'enter to confirm · esc to cancel',
    ]
    const box = [`${RULE} scherff-mobile-devam-3 ─`, '', RULE, '  ⏵⏵ auto mode on (shift+tab to cycle) · ↓ to manage', '', '● main']
    const tasks = ['○ general-purpose  Waiting for check and PG test results', '○ explorer  Searching', '○ reviewer  Reading']
    for (const n of [0, 1, 3]) {
      const out = parseSelectMenu(['scherff: hi', '', ...menu, ...box, ...tasks.slice(0, n)].join('\n'))
      expect(out).toEqual({ question: 'Teach auto mode about your environment?', options: ['Yes', 'Not now', "Don't show again"] })
    }
  })

  test('ignores a menu quoted in the transcript above a normal prompt', () => {
    const quoted = [
      '⏺ The menu looked like this:',
      '  Teach auto mode about your environment?',
      '    1. Yes',
      '    2. Not now',
      '  enter to confirm · esc to cancel',
      '',
      RULE,
      '❯ ',
      RULE,
      '  ⏵⏵ auto mode on',
      '● main',
    ].join('\n')
    expect(parseSelectMenu(quoted)).toBeUndefined()
  })
})
