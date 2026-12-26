import { describe, expect, test } from 'bun:test'
import type { ExecResult } from '../src/index'
import { CLAUDE_EFFORTS } from '../src/claude/models'
import type { ClaudeModel } from '../src/claude/models'
import { ModelMenu, modelMenu } from '../src/tmux/model-menu'
import { OFFER } from './support/setup-offer'

const RULE = '─'.repeat(60)
const LABELS = ['High', 'Medium', 'Low', 'xHigh', 'Max']
const labelOf = (level: number): string => LABELS.find((label) => label.toLowerCase() === CLAUDE_EFFORTS[level]) ?? ''
const ROWS = [
  'Default (recommended)  Opus 5.6 · For complex work',
  'Opus 5.6      For complex work',
  'Sonnet 5.6    Most efficient',
  'Fable 5.2     Toughest',
  'Haiku 5.5 ✔   Fastest',
]
const MENU_NAMES = ['default', 'opus', 'sonnet', 'fable', 'haiku']

const dialog = (body: string): string => `▔▔▔▔\n  Switch?\n${body}\n  enter to confirm · esc to cancel\n`
const CACHED = dialog('  ❯ 1. Yes, switch to Sonnet 5.6\n    2. No, go back')
const CREDITS = dialog('  Fable 5.2 runs on usage credits.\n  ❯ No, keep my current model\n    Upgrade')

interface Terminal {
  exec: (cmd: string[]) => Promise<ExecResult>
  keys: string[]
  picked: () => string | undefined
  screen: () => string
}

function terminal(asks: (row: number) => string | undefined = () => undefined, opts: { frozen?: boolean; efforts?: boolean; offer?: boolean } = {}): Terminal {
  const keys: string[] = []
  let mode: 'prompt' | 'menu' | 'dialog' = 'prompt'
  let offered = opts.offer === true
  let input = 'half a thought'
  let row = 4
  let level = 0
  let question = ''
  let picked: string | undefined
  let hidden = 0
  let deaf = 0
  const said: string[] = ['  ⎿  Set model to Haiku 5.5 for this session only']
  const accept = (): void => {
    picked = `${MENU_NAMES[row] ?? ''}[${CLAUDE_EFFORTS[level] ?? ''}]`
    said.push(`  ⎿  Set model to ${ROWS[row] ?? ''}`)
    mode = 'prompt'
  }
  const menu = (): string =>
    [
      'old text 1. Opus',
      '▔▔▔▔',
      '  Select model',
      '  Your pick is the default for new sessions.',
      '',
      ...ROWS.map((text, i) => `  ${i === row ? '❯' : ' '} ${String(i + 1)}.  ${text}`),
      '    ▸   More models',
      ...(opts.efforts === false ? [] : [`  ● ${labelOf(level)} effort (default) ←/→ to adjust`]),
      '  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel',
      '',
    ].join('\n')
  const prompt = (): string => `${said.join('\n')}\n${offered ? OFFER : ''}${RULE}\n❯ ${input}\n${RULE}\n  auto mode on`
  const screen = (): string => {
    if (mode === 'menu') return menu()
    if (mode === 'prompt') return prompt()
    if (hidden === 0) return question
    hidden -= 1
    return prompt()
  }
  const onPrompt = (key: string): void => {
    if (key !== 'C-u' && key !== 'Enter') {
      input += key
      return
    }
    if (key === 'Enter' && input === '/model' && opts.frozen !== true) mode = 'menu'
    input = ''
  }
  const apply = (): void => {
    const asked = asks(row)
    if (asked === undefined) {
      accept()
      return
    }
    question = asked
    hidden = 2
    deaf = 1
    mode = 'dialog'
  }
  const moves: Record<string, () => void> = {
    Down: () => (row = Math.min(row + 1, ROWS.length - 1)),
    Up: () => (row = Math.max(row - 1, 0)),
    Right: () => (level = Math.min(level + 1, CLAUDE_EFFORTS.length - 1)),
    Left: () => (level = Math.max(level - 1, 0)),
    Escape: () => (mode = 'prompt'),
    Enter: () => {
      throw new Error('enter would change the default of the computer')
    },
    s: apply,
  }
  const onKey = (key: string): void => {
    if (offered) offered = key !== 'Escape'
    else if (mode === 'prompt') onPrompt(key)
    else if (mode === 'menu') moves[key]?.()
    else if (deaf > 0) deaf -= 1
    else if (key === 'Enter') accept()
    else mode = 'prompt'
  }
  const exec = (cmd: string[]): Promise<ExecResult> => {
    if (cmd[1] === 'capture-pane') return Promise.resolve({ code: 0, out: screen() })
    const key = cmd.at(-1) ?? ''
    keys.push(key)
    onKey(key)
    return Promise.resolve({ code: 0, out: '' })
  }
  return { exec, keys, picked: () => picked, screen }
}

const menuOf = (t: Terminal): ModelMenu => new ModelMenu(t.exec, { sleep: () => Promise.resolve() })
const pick = (t: Terminal, wanted: ClaudeModel) => menuOf(t).pick('%1', wanted)

describe('model menu', () => {
  test('moves to the model and the level and applies them to this session only', async () => {
    const t = terminal()
    expect(await pick(t, { id: 'opus', effort: 'high' })).toBe('set')
    expect(t.picked()).toBe('opus[high]')
    expect(t.keys).toEqual(['C-u', '/model', 'Enter', 'Up', 'Up', 'Up', 'Right', 'Right', 's'])
  })

  test('closes the offer to set up auto mode, which swallows typed text, before it types', async () => {
    const t = terminal(undefined, { offer: true })
    expect(await pick(t, { id: 'opus', effort: 'low' })).toBe('set')
    expect(t.picked()).toBe('opus[low]')
    expect(t.keys.slice(0, 3)).toEqual(['Escape', 'C-u', '/model'])
  })

  test('confirms the question about the cached conversation', async () => {
    const t = terminal(() => CACHED)
    expect(await pick(t, { id: 'sonnet', effort: 'low' })).toBe('set')
    expect(t.picked()).toBe('sonnet[low]')
    expect(t.keys.at(-1)).toBe('Enter')
  })

  test('leaves a question it does not know with escape and reports the model as refused', async () => {
    const t = terminal(() => CREDITS)
    expect(await pick(t, { id: 'fable', effort: 'low' })).toBe('refused')
    expect(t.picked()).toBeUndefined()
    expect(t.keys.at(-1)).toBe('Escape')
    expect(t.screen()).toContain(RULE)
  })

  test('a model that is not in the menu is refused and the menu is closed', async () => {
    const t = terminal()
    expect(await pick(t, { id: 'gone', effort: 'low' })).toBe('refused')
    expect(t.keys.at(-1)).toBe('Escape')
    expect(t.screen()).toContain(RULE)
  })

  test('a menu without levels still takes the model', async () => {
    const t = terminal(undefined, { efforts: false })
    expect(await pick(t, { id: 'sonnet', effort: 'max' })).toBe('set')
  })

  test('a menu that never opens gives up without another enter', async () => {
    const t = terminal(undefined, { frozen: true })
    expect(await pick(t, { id: 'opus', effort: 'low' })).toBe('stuck')
    expect(t.keys).toEqual(['C-u', '/model', 'Enter'])
  })

  test('a pane is marked while its menu is open and a second pick does not type into it', async () => {
    const t = terminal()
    const menu = menuOf(t)
    const first = menu.pick('%1', { id: 'opus', effort: 'low' })
    expect(menu.isWorking('%1')).toBe(true)
    expect(await menu.pick('%1', { id: 'haiku', effort: 'low' })).toBe('stuck')
    expect(await first).toBe('set')
    expect(menu.isWorking('%1')).toBe(false)
    expect(t.picked()).toBe('opus[low]')
  })

  test('text about the menu in the conversation is not taken for the menu', () => {
    expect(modelMenu('press s to use this session only\n\n1. Opus\n\n2. Sonnet\n\na\n\nb\n\nc\n\nd\n❯ ')).toBeUndefined()
  })
})
