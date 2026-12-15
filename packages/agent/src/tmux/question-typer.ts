import type { Exec } from '../util/exec'
import { answerKeys, questionScreen, selectedOption, type AnswerPick, type Question, type ScreenState } from './question-screen'
import { POLL_MS } from './startup-prompts'

export type TypeResult = 'sent' | 'typing' | 'closed' | 'stuck' | 'missing' | 'moved'

export const ANSWER_VERIFY_MS = 5_000
export const STEP_WAIT_MS = 2_000
export const STEP_POLL_MS = 50

const realSleep = (ms: number) => Bun.sleep(ms)

export class QuestionTyper {
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number

  constructor(
    private readonly exec: Exec,
    opts: { sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
  ) {
    this.sleep = opts.sleep ?? realSleep
    this.now = opts.now ?? Date.now
  }

  async type(pane: string, questions: Question[], picks: AnswerPick[]): Promise<TypeResult> {
    let screen = await this.capture(pane)
    if (screen === undefined) return 'missing'
    const first = questionScreen(screen, questions)
    if (first === 'closed') return 'missing'
    if (first === 'review') return 'moved'
    if (first !== 'open') return first
    for (const step of answerKeys(questions, picks)) {
      if ('select' in step && selectedOption(screen) === step.select) continue
      const args = 'keys' in step ? step.keys : ['-l', '--', step.literal]
      if ((await this.exec(['tmux', 'send-keys', '-t', pane, ...args])).code !== 0) return 'stuck'
      const next = await this.changed(pane, screen)
      if (next === undefined) return 'stuck'
      screen = next
    }
    return this.verifyClosed(pane, questions)
  }

  private async verifyClosed(pane: string, questions: Question[]): Promise<TypeResult> {
    const deadline = this.now() + ANSWER_VERIFY_MS
    while (this.now() < deadline) {
      await this.sleep(POLL_MS)
      const now = await this.state(pane, questions)
      if (now === undefined) return 'stuck'
      if (now === 'closed') return 'sent'
    }
    return 'stuck'
  }

  private async changed(pane: string, before: string): Promise<string | undefined> {
    const deadline = this.now() + STEP_WAIT_MS
    while (this.now() < deadline) {
      await this.sleep(STEP_POLL_MS)
      const now = await this.capture(pane)
      if (now === undefined) return undefined
      if (now !== before) return now
    }
    return undefined
  }

  private async state(pane: string, questions: Question[]): Promise<ScreenState | undefined> {
    const out = await this.capture(pane)
    return out === undefined ? undefined : questionScreen(out, questions)
  }

  private async capture(pane: string): Promise<string | undefined> {
    const r = await this.exec(['tmux', 'capture-pane', '-p', '-J', '-S', '-200', '-t', pane])
    return r.code === 0 ? r.out : undefined
  }
}
