import { describe, expect, test } from 'bun:test'
import { ANSWER_VERIFY_MS, QuestionTyper, STEP_WAIT_MS, type ExecResult, type Question } from '../src/index'

const city: Question = { question: 'Which city?', options: [{ label: 'Paris' }, { label: 'Rome' }], multiSelect: false }
const color: Question = { question: 'Hangi color?', options: [{ label: 'Red' }, { label: 'Blue' }], multiSelect: false }
const OPEN = 'Which city?\n❯ 1. Paris\n  2. Rome\n  3. Type something.\nEnter to select · ↑/↓ to navigate · Esc to cancel'
const TYPING = OPEN.replace('  3. Type something.', '❯ 3. Old')
const CLOSED = '⏺ Answer\n❯ '
const REVIEW = 'Review your answers\n\n ● Which city?\n   → Rome\n\nReady to submit your answers?\n\n❯ 1. Submit answers\n  2. Cancel'
const Q2_OPEN = '☐ City  ☐ Color  ✔ Submit\n\nHangi color?\n❯ 1. Red\n  2. Blue\n  3. Type something.\nTab/Arrow keys to navigate · Esc to cancel'
const PAIR_OPEN = '☐ City  ☐ Color  ✔ Submit\n\nWhich city?\n❯ 1. Paris\n  2. Rome\n  3. Type something.\nTab/Arrow keys to navigate · Esc to cancel'

function setup(panes: (string | null)[], failSend?: number, frozen = false) {
  const calls: string[][] = []
  let i = 0
  let sent = 0
  let t = 0
  const exec = (cmd: string[]): Promise<ExecResult> => {
    calls.push(cmd)
    if (cmd[1] === 'capture-pane') {
      const p = panes[Math.min(i++, panes.length - 1)]
      return Promise.resolve(p === null || p === undefined ? { code: 1, out: "can't find pane" } : { code: 0, out: frozen ? p : `${p}\n·${String(sent)}` })
    }
    return Promise.resolve({ code: sent++ === failSend ? 1 : 0, out: '' })
  }
  const typer = new QuestionTyper(exec, {
    sleep: (ms) => {
      t += ms
      return Promise.resolve()
    },
    now: () => t,
  })
  return { typer, calls }
}
const sends = (calls: string[][]) => calls.filter((c) => c[1] === 'send-keys')

describe('question typer on a confirm menu', () => {
  const menu: Question = {
    question: 'Teach auto mode?',
    options: [{ label: 'Yes' }, { label: 'Not now' }, { label: 'Never' }],
    multiSelect: false,
    preview: true,
  }
  const OPEN_MENU = 'Teach auto mode?\n\n  1. Yes\n  2. Not now\n❯ 3. Never\n\nenter to confirm · esc to cancel'

  test('types the digit and confirms with enter, skipping the digit when the cursor is already there', async () => {
    const moved = setup([OPEN_MENU, OPEN_MENU.replace('❯ 3. Never', '  3. Never').replace('  1. Yes', '❯ 1. Yes'), CLOSED])
    expect(await moved.typer.type('%1', [menu], [{ option: 0 }])).toBe('sent')
    expect(sends(moved.calls).map((c) => c.slice(4))).toEqual([['1'], ['Enter']])
    const there = setup([OPEN_MENU, OPEN_MENU, CLOSED])
    expect(await there.typer.type('%1', [menu], [{ option: 2 }])).toBe('sent')
    expect(sends(there.calls).map((c) => c.slice(4))).toEqual([['Enter']])
  })
})

describe('question typer', () => {
  test('sends digit and returns sent once closed', async () => {
    const { typer, calls } = setup([OPEN, CLOSED])
    expect(await typer.type('%1', [city], [{ option: 1 }])).toBe('sent')
    expect(sends(calls)).toEqual([['tmux', 'send-keys', '-t', '%1', '2']])
  })
  test('captures joined lines with some scrollback', async () => {
    const { typer, calls } = setup([OPEN, CLOSED])
    await typer.type('%1', [city], [{ option: 1 }])
    expect(calls[0]).toEqual(['tmux', 'capture-pane', '-p', '-J', '-S', '-200', '-t', '%1'])
  })
  test('literal is a single argv element after an option terminator', async () => {
    const { typer, calls } = setup([OPEN, CLOSED])
    await typer.type('%1', [city], [{ text: 'Springfield a;b' }])
    expect(sends(calls)).toContainEqual(['tmux', 'send-keys', '-t', '%1', '-l', '--', 'Springfield a;b'])
  })
  const freeText: [string, string][] = [
    ['-R foo', '-R foo'],
    ['abc;', 'abc\\;'],
    ['a\nb', 'a b'],
  ]
  for (const [text, literal] of freeText) {
    test(`free text ${JSON.stringify(text)} is sent as ${JSON.stringify(literal)}`, async () => {
      const { typer, calls } = setup([OPEN, CLOSED])
      await typer.type('%1', [city], [{ text }])
      expect(sends(calls)).toEqual([
        ['tmux', 'send-keys', '-t', '%1', '3'],
        ['tmux', 'send-keys', '-t', '%1', '-l', '--', literal],
        ['tmux', 'send-keys', '-t', '%1', 'Enter'],
      ])
    })
  }
  test('a failing send-keys stops typing and is stuck', async () => {
    const { typer, calls } = setup([OPEN, CLOSED], 1)
    expect(await typer.type('%1', [city], [{ text: 'x' }])).toBe('stuck')
    expect(sends(calls)).toHaveLength(2)
    expect(calls.at(-1)?.[1]).toBe('send-keys')
  })
  test('typing screen sends nothing', async () => {
    const { typer, calls } = setup([TYPING])
    expect(await typer.type('%1', [city], [{ option: 0 }])).toBe('typing')
    expect(sends(calls)).toHaveLength(0)
  })
  test('no question screen at first is missing and sends nothing', async () => {
    const { typer, calls } = setup([CLOSED])
    expect(await typer.type('%1', [city], [{ option: 0 }])).toBe('missing')
    expect(sends(calls)).toHaveLength(0)
  })
  test('first capture failure is missing', async () => {
    const { typer, calls } = setup([null])
    expect(await typer.type('%1', [city], [{ option: 0 }])).toBe('missing')
    expect(sends(calls)).toHaveLength(0)
  })
  test('review page before typing sends nothing', async () => {
    const { typer, calls } = setup([REVIEW])
    expect(await typer.type('%1', [city, color], [{ option: 1 }, { option: 0 }])).toBe('moved')
    expect(sends(calls)).toHaveLength(0)
  })
  test('review page that stays after typing is stuck, not sent', async () => {
    const { typer } = setup([PAIR_OPEN, REVIEW])
    expect(await typer.type('%1', [city, color], [{ option: 1 }, { option: 0 }])).toBe('stuck')
  })
  test('a later question of the set on screen is moved and sends nothing', async () => {
    const { typer, calls } = setup([Q2_OPEN])
    expect(await typer.type('%1', [city, color], [{ option: 1 }, { option: 0 }])).toBe('moved')
    expect(sends(calls)).toHaveLength(0)
  })
  test('capture failure after keys is stuck', async () => {
    const { typer, calls } = setup([OPEN, null])
    expect(await typer.type('%1', [city], [{ option: 0 }])).toBe('stuck')
    expect(sends(calls)).toHaveLength(1)
  })
  test('stays open until timeout is stuck', async () => {
    const { typer, calls } = setup([OPEN])
    expect(await typer.type('%1', [city], [{ option: 0 }])).toBe('stuck')
    expect(ANSWER_VERIFY_MS).toBe(5_000)
    expect(sends(calls)).toHaveLength(1)
  })
})

describe('question typer pacing', () => {
  test('never sends the next key before the screen reacted to the previous one, since a burst is read as one input and dropped', async () => {
    const { typer, calls } = setup([PAIR_OPEN, PAIR_OPEN, CLOSED])
    expect(await typer.type('%1', [city, color], [{ option: 0 }, { option: 1 }])).toBe('sent')
    const ops = calls.map((c) => c[1])
    const keyAt = ops.flatMap((o, i) => (o === 'send-keys' ? [i] : []))
    expect(keyAt.length).toBe(3)
    for (let k = 1; k < keyAt.length; k++) expect(ops.slice((keyAt[k - 1] ?? 0) + 1, keyAt[k]).includes('capture-pane')).toBe(true)
  })
  test('a key the screen never reacts to is stuck and no further keys are sent', async () => {
    const { typer, calls } = setup([PAIR_OPEN], undefined, true)
    expect(await typer.type('%1', [city, color], [{ option: 0 }, { option: 1 }])).toBe('stuck')
    expect(sends(calls).length).toBe(1)
    expect(STEP_WAIT_MS).toBe(2_000)
  })

  test('a preview question moves to the option and confirms with Enter; on the option already it only presses Enter', async () => {
    const layout: Question = { question: 'Pick a layout?', options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }], multiSelect: false, preview: true }
    const screen = (n: number) =>
      `Pick a layout?\n${[1, 2, 3].map((i) => `${i === n ? '❯' : ' '} ${String(i)}. ${'ABC'.charAt(i - 1)}   │ box │`).join('\n')}\nEnter to select · ↑/↓ to navigate · n to add notes · Esc to cancel`
    const moved = setup([screen(1), screen(2), CLOSED])
    expect(await moved.typer.type('%1', [layout], [{ option: 1 }])).toBe('sent')
    expect(sends(moved.calls).map((c) => c.slice(4))).toEqual([['2'], ['Enter']])
    const already = setup([screen(1), CLOSED])
    expect(await already.typer.type('%1', [layout], [{ option: 0 }])).toBe('sent')
    expect(sends(already.calls).map((c) => c.slice(4))).toEqual([['Enter']])
  })
})

describe('question typer with Turkish text, emoji and wide characters', () => {
  const asked: Question = { question: "İstanbul'a ışık 🙂 東京 için mi gidelim?", options: [{ label: 'Evet 🙂' }, { label: 'Hayır' }] }
  const screen = "İstanbul'a ışık 🙂 東京\niçin mi gidelim?\n❯ 1. Evet 🙂\n  2. Hayır\n  3. Type something.\nEnter to select · ↑/↓ to navigate · Esc to cancel"
  test('finds the open question and types the pick', async () => {
    const { typer, calls } = setup([screen, CLOSED])
    expect(await typer.type('%1', [asked], [{ option: 1 }])).toBe('sent')
    expect(sends(calls)).toEqual([['tmux', 'send-keys', '-t', '%1', '2']])
  })
  test('types wide free text as one literal', async () => {
    const { typer, calls } = setup([screen, CLOSED])
    await typer.type('%1', [asked], [{ text: '東京 🙂 ışık' }])
    expect(sends(calls)).toContainEqual(['tmux', 'send-keys', '-t', '%1', '-l', '--', '東京 🙂 ışık'])
  })
})

describe('question typer with the dialog text quoted in scrollback', () => {
  const quote = '⏺ Earlier:\n  Which city?\n  Enter to select · Esc to cancel\n'
  const bar = '─'.repeat(40)
  const box = (tasks: number) =>
    [`${bar} session ─`, '', bar, '  ⏵⏵ auto mode on', '', '● main', ...['○ agent  Waiting', '○ agent2  Waiting', '○ agent3  Waiting'].slice(0, tasks)].join(
      '\n',
    )
  const closed = `${quote}⏺ Answer\n\n${bar}\n❯ \n${bar}\n  ⏵⏵ auto mode on`

  test('reports sent when the dialog closed but its text is still above', async () => {
    const { typer } = setup([`${quote}${OPEN}`, closed])
    expect(await typer.type('%1', [city], [{ option: 1 }])).toBe('sent')
  })

  test('does not treat quoted text as an open dialog', async () => {
    const { typer, calls } = setup([closed])
    expect(await typer.type('%1', [city], [{ option: 1 }])).toBe('missing')
    expect(sends(calls)).toEqual([])
  })

  test('answers a real dialog above the bottom box whatever the number of status lines', async () => {
    for (const n of [0, 1, 3]) {
      const open = `${quote}${OPEN}\n${box(n)}`
      const { typer, calls } = setup([open, closed])
      expect(await typer.type('%1', [city], [{ option: 0 }])).toBe('sent')
      expect(sends(calls)).toEqual([['tmux', 'send-keys', '-t', '%1', '1']])
    }
  })
})
