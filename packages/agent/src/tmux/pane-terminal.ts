import { TERMINAL_KEYS } from '@scherff/protocol'
import type { Exec } from '../util/exec'
import { closeSetupOffer } from './setup-offer'

export type TerminalKey = (typeof TERMINAL_KEYS)[number]

export interface TerminalOp {
  type?: string
  text?: string
  keys?: TerminalKey[]
  screen?: boolean
}

export interface TerminalResult {
  ok: boolean
  screen?: string
}

export const TYPE_SETTLE_MS = 150
export const SCREEN_SETTLE_MS = 500
export const INPUT_WAIT_MS = 2_000
export const INPUT_POLL_MS = 100
const TAIL_CHARS = 24

const RULE = /^\s*─{8,}/

export const fingerprint = (s: string) => s.toLocaleLowerCase('tr').replace(/[^\p{L}\p{N}]+/gu, '')

export function inputBox(screen: string): string {
  const lines = screen.split('\n')
  const rules = lines.flatMap((l, i) => (RULE.test(l) ? [i] : []))
  const first = rules.at(-2)
  const last = rules.at(-1)
  if (first === undefined || last === undefined) return lines.slice(-5).join('\n')
  return lines.slice(first + 1, last).join('\n')
}

const realSleep = (ms: number) => Bun.sleep(ms)

export class PaneTerminal {
  private readonly sleep: (ms: number) => Promise<void>

  constructor(
    private readonly exec: Exec,
    opts: { sleep?: (ms: number) => Promise<void> } = {},
  ) {
    this.sleep = opts.sleep ?? realSleep
  }

  async run(pane: string, op: TerminalOp): Promise<TerminalResult> {
    const send = async (args: string[]) => (await this.exec(['tmux', 'send-keys', '-t', pane, ...args])).code === 0
    if (op.type !== undefined && !(await this.submit(pane, op.type, send))) return { ok: false }
    if (op.text !== undefined && !(await send(['-l', '--', op.text]))) return { ok: false }
    if (op.keys?.length && !(await send(op.keys))) return { ok: false }
    if (!op.screen) return { ok: true }
    if (op.type !== undefined || op.text !== undefined || op.keys?.length) await this.sleep(SCREEN_SETTLE_MS)
    const r = await this.exec(['tmux', 'capture-pane', '-p', '-t', pane])
    return r.code === 0 ? { ok: true, screen: r.out } : { ok: false }
  }

  private async submit(pane: string, text: string, send: (args: string[]) => Promise<boolean>): Promise<boolean> {
    const tail = fingerprint(text).slice(-TAIL_CHARS)
    const typed = async () => {
      const r = await this.exec(['tmux', 'capture-pane', '-p', '-t', pane])
      return r.code === 0 ? fingerprint(inputBox(r.out)).includes(tail) : undefined
    }
    await closeSetupOffer(this.exec, this.sleep, pane)
    if (!(await send(['C-u'])) || !(await send(['BSpace'])) || !(await send(['-l', '--', text]))) return false
    if (!tail) {
      await this.sleep(TYPE_SETTLE_MS)
      return send(['Enter'])
    }
    await this.until(async () => (await typed()) !== false)
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!(await send(['Enter']))) return false
      if (await this.until(async () => (await typed()) === false)) return true
    }
    return false
  }

  private async until(check: () => Promise<boolean>): Promise<boolean> {
    for (let waited = 0; waited <= INPUT_WAIT_MS; waited += INPUT_POLL_MS) {
      await this.sleep(waited === 0 ? TYPE_SETTLE_MS : INPUT_POLL_MS)
      if (await check()) return true
    }
    return false
  }
}
