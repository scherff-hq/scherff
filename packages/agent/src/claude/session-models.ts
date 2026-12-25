import type { SessionInfo } from '@scherff/protocol'
import type { AgentState } from '../state/agent-state'
import type { UsageSample } from '../transcript/context'
import { claudeModelId } from './models'

export class SessionModels {
  private readonly picked = new Set<string>()

  constructor(private readonly state: AgentState) {}

  of(sessionId: string | undefined): string | undefined {
    return sessionId === undefined ? undefined : this.state.modelForSession(sessionId)
  }

  start(s: SessionInfo, hint: { model?: string } | undefined): void {
    const model = hint?.model ?? this.of(s.sessionId)
    if (model !== undefined) this.pick(s, model)
  }

  pick(s: SessionInfo, model: string): void {
    s.modelChoice = model
    this.picked.add(s.tag)
    this.learn(s)
  }

  learn(s: SessionInfo): void {
    if (s.sessionId === undefined || s.modelChoice === undefined || !this.picked.has(s.tag)) return
    if (this.of(s.sessionId) !== s.modelChoice) this.state.setModelForSession(s.sessionId, s.modelChoice)
  }

  seen(s: SessionInfo, sample: UsageSample, turnEnded: boolean): void {
    const stored = this.of(s.sessionId)
    if (stored !== undefined) this.picked.add(s.tag)
    const known = stored ?? s.modelChoice
    const model = turnEnded || known === undefined ? (claudeModelId(sample.model, sample.effort) ?? known) : known
    if (model === undefined) return
    s.modelChoice = model
    this.learn(s)
  }
}
