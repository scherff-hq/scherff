import type { InterruptedSession } from '@scherff/protocol'
import type { AgentState } from '../state/agent-state'
import type { SessionTable } from './session-table'

export interface InterruptedOptions {
  state: AgentState
  table: SessionTable
  bootId(): Promise<string | undefined>
}

export class InterruptedSessions {
  private boot: string | undefined
  private readonly pending = new Set<string>()
  private readonly absent = new Set<string>()

  constructor(private readonly options: InterruptedOptions) {}

  async start(): Promise<void> {
    const { state, table } = this.options
    const boot = await this.options.bootId()
    if (boot === undefined) return
    const known = state.load().boot
    if (known === boot) return
    this.boot = boot
    if (known !== undefined) for (const { sessionId } of table.storedTags()) if (table.hasStoredConversation(sessionId)) this.pending.add(sessionId)
    this.settle()
  }

  list(): InterruptedSession[] {
    const { table } = this.options
    return [...this.pending].flatMap((sessionId) => {
      const cwd = table.storedSession(sessionId)?.cwd
      return cwd === undefined || table.bySessionId(sessionId) !== undefined ? [] : [{ sessionId, cwd }]
    })
  }

  sweep(): void {
    const { table } = this.options
    const gone = table.storedTags().filter(({ tag }) => table.get(tag)?.connected !== true)
    const old = gone.filter(({ tag }) => this.absent.has(tag))
    this.absent.clear()
    for (const { tag } of gone) this.absent.add(tag)
    table.forgetTags(old.map(({ tag }) => tag))
    for (const { sessionId } of old) this.pending.delete(sessionId)
    this.settle()
  }

  private settle(): void {
    const { boot } = this
    if (boot === undefined || this.pending.size > 0) return
    this.options.state.update((data) => {
      data.boot = boot
    })
    this.boot = undefined
  }
}
