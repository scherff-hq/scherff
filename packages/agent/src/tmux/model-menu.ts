import type { ClaudeModel } from '../claude/models'
import { CLAUDE_EFFORTS } from '../claude/models'
import type { Exec } from '../util/exec'
import { fingerprint, inputBox } from './pane-terminal'
import { closeSetupOffer } from './setup-offer'

export type ModelPick = 'set' | 'refused' | 'stuck'

const MENU_STEP_MS = 3_000
const MENU_POLL_MS = 100
const MAX_STEPS = 24
const COMMAND = '/model'

const MENU_TITLE = 'Select model'
const MENU_FOOTER = /\bs to use this session only\b/
const DIALOG_FOOTER = /enter to confirm\s*·\s*esc to cancel/i
const SWITCH_ANYWAY = 'Yes, switch'
const ROW = /^\s*(❯)?\s*\d+\.\s+(\S+)/
const EFFORT = /\b(low|medium|high|xhigh|max) effort\b/i
const FOOTER_LINES = 4
const RESULT = /⎿\s+(?:Set model to|Kept model as)\s+(\w+)/
const QUIET_POLLS = 6
const PRESS_ATTEMPTS = 6
const PRESS_WAIT_MS = 700

export interface ModelMenuScreen {
  rows: string[]
  at: number
  effort: number | undefined
}

const filled = (screen: string): string[] => screen.split('\n').filter((line) => line.trim() !== '')

const footerOf = (screen: string): string => filled(screen).slice(-FOOTER_LINES).join(' ')

const isDialog = (screen: string): boolean => DIALOG_FOOTER.test(footerOf(screen))

export function modelMenu(screen: string): ModelMenuScreen | undefined {
  if (!MENU_FOOTER.test(footerOf(screen))) return undefined
  const lines = filled(screen)
  const shown = lines.slice(lines.findLastIndex((line) => line.trim() === MENU_TITLE) + 1)
  const rows = shown.flatMap((line) => {
    const match = ROW.exec(line)
    return match === null ? [] : [{ name: (match[2] ?? '').toLowerCase(), selected: match[1] !== undefined }]
  })
  const effort = shown.flatMap((line) => EFFORT.exec(line)?.[1]?.toLowerCase() ?? []).at(-1)
  const level = CLAUDE_EFFORTS.findIndex((known) => known === effort)
  return { rows: rows.map((row) => row.name), at: rows.findIndex((row) => row.selected), effort: level < 0 ? undefined : level }
}

function modelKey(menu: ModelMenuScreen, wanted: ClaudeModel): 'Up' | 'Down' | 'Left' | 'Right' | 's' | undefined {
  const row = menu.rows.indexOf(wanted.id)
  if (row < 0 || menu.at < 0) return undefined
  if (menu.at !== row) return menu.at < row ? 'Down' : 'Up'
  const level = CLAUDE_EFFORTS.indexOf(wanted.effort)
  if (menu.effort === undefined || menu.effort === level) return 's'
  return menu.effort < level ? 'Right' : 'Left'
}

const isOpen = (screen: string): boolean => modelMenu(screen) !== undefined || isDialog(screen)

const realSleep = (ms: number) => Bun.sleep(ms)

export class ModelMenu {
  private readonly working = new Set<string>()
  private readonly sleep: (ms: number) => Promise<void>

  constructor(
    private readonly exec: Exec,
    opts: { sleep?: (ms: number) => Promise<void> } = {},
  ) {
    this.sleep = opts.sleep ?? realSleep
  }

  isWorking(pane: string): boolean {
    return this.working.has(pane)
  }

  async pick(pane: string, wanted: ClaudeModel): Promise<ModelPick> {
    if (this.working.has(pane)) return 'stuck'
    this.working.add(pane)
    try {
      const result = await this.choose(pane, wanted)
      if (result !== 'set') await this.leave(pane)
      return result
    } finally {
      this.working.delete(pane)
    }
  }

  private async choose(pane: string, wanted: ClaudeModel): Promise<ModelPick> {
    let screen = await this.open(pane)
    for (let step = 0; step < MAX_STEPS && screen !== undefined; step++) {
      const menu = modelMenu(screen)
      if (menu === undefined) return 'stuck'
      const key = modelKey(menu, wanted)
      if (key === undefined) return 'refused'
      if (!(await this.send(pane, key))) return 'stuck'
      if (key === 's') return this.settle(pane, wanted)
      const before = screen
      screen = await this.until(pane, (now) => now !== before)
    }
    return 'stuck'
  }

  private async open(pane: string): Promise<string | undefined> {
    await closeSetupOffer(this.exec, this.sleep, pane)
    const typed = (await this.send(pane, 'C-u')) && (await this.send(pane, '-l', '--', COMMAND))
    if (!typed) return undefined
    const ready = await this.until(pane, (now) => fingerprint(inputBox(now)) === fingerprint(COMMAND))
    if (ready === undefined || !(await this.send(pane, 'Enter'))) return undefined
    return this.until(pane, (now) => modelMenu(now) !== undefined)
  }

  private async settle(pane: string, wanted: ClaudeModel): Promise<ModelPick> {
    const next = await this.outcome(pane, wanted)
    if (next === undefined) return 'stuck'
    if (!isDialog(next)) return 'set'
    if (
      filled(next)
        .findLast((line) => line.trimStart().startsWith('❯'))
        ?.includes(SWITCH_ANYWAY) !== true
    )
      return 'refused'
    return (await this.press(pane, 'Enter', isDialog)) ? 'set' : 'stuck'
  }

  private outcome(pane: string, wanted: ClaudeModel): Promise<string | undefined> {
    let quiet = 0
    return this.until(pane, (now) => {
      if (isDialog(now)) return true
      const answered = modelMenu(now) === undefined && RESULT.exec(filled(now).findLast((line) => RESULT.test(line)) ?? '')?.[1]?.toLowerCase() === wanted.id
      quiet = answered ? quiet + 1 : 0
      return quiet >= QUIET_POLLS
    })
  }

  private async leave(pane: string): Promise<void> {
    const screen = await this.capture(pane)
    if (screen === undefined) return
    if (isOpen(screen)) await this.press(pane, 'Escape', isOpen)
    else if (fingerprint(inputBox(screen)) === fingerprint(COMMAND)) await this.send(pane, 'C-u')
  }

  private async press(pane: string, key: string, open: (screen: string) => boolean): Promise<boolean> {
    for (let attempt = 0; attempt < PRESS_ATTEMPTS; attempt++) {
      if (!(await this.send(pane, key))) return false
      if ((await this.until(pane, (now) => !open(now), PRESS_WAIT_MS)) !== undefined) return true
    }
    return false
  }

  private async until(pane: string, check: (screen: string) => boolean, limitMs = MENU_STEP_MS): Promise<string | undefined> {
    for (let waited = 0; waited < limitMs; waited += MENU_POLL_MS) {
      await this.sleep(MENU_POLL_MS)
      const screen = await this.capture(pane)
      if (screen === undefined) return undefined
      if (check(screen)) return screen
    }
    return undefined
  }

  private async send(pane: string, ...keys: string[]): Promise<boolean> {
    return (await this.exec(['tmux', 'send-keys', '-t', pane, ...keys])).code === 0
  }

  private async capture(pane: string): Promise<string | undefined> {
    const r = await this.exec(['tmux', 'capture-pane', '-p', '-t', pane])
    return r.code === 0 ? r.out : undefined
  }
}
