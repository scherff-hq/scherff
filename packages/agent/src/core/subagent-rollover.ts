import type { CoreContext } from './context'
import type { Rollover } from './rollover'
import { needsSubagentRollover, subagentInstructionText, subagentNotePathFor } from './rollover-text'

export class SubagentRollover {
  private readonly instructed = new Map<string, Set<string>>()

  constructor(
    private readonly ctx: CoreContext,
    private readonly rollover: Rollover,
    private readonly transcriptOf: (tag: string) => string | undefined,
  ) {}

  check(tag: string): void {
    const { deps } = this.ctx
    const cfg = deps.rollover
    const home = deps.scherffHome
    if (!cfg || home === undefined || !deps.subagentContexts) return
    const path = this.transcriptOf(tag)
    if (path === undefined) return
    const all = deps.subagentContexts(path)
    const seen = this.instructed.get(tag) ?? new Set<string>()
    for (const id of seen) if (!all.some((a) => a.id === id && !a.finished)) seen.delete(id)
    this.instructed.set(tag, seen)
    for (const a of all) {
      if (a.finished || seen.has(a.id) || !needsSubagentRollover(a.used, cfg) || a.used === undefined) continue
      seen.add(a.id)
      this.send(tag, subagentInstructionText(a.id, a.description, a.used, subagentNotePathFor(home, tag, a.id)))
    }
  }

  forget(tag: string): void {
    this.instructed.delete(tag)
  }

  private send(tag: string, text: string): void {
    try {
      this.rollover.deliver(tag, text)
    } catch (e) {
      this.ctx.failed(e)
    }
  }
}
