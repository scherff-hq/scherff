import type { ActionHandlers } from '../input/common'
import type { ControlDeps } from '../control/common'
import type { GoneWaiters } from '../control/gone'
import { HandoffFavorites } from './handoff-favorites'
import { HandoffFlow } from './handoff-flow'
import { closedOffer } from './handoff-offer'
import type { HandoffTranscripts } from './handoff-steps'
import type { InputExtension } from '../input/user-input'

export interface Handoff {
  actions: ActionHandlers
  extension: Pick<InputExtension, 'offer'>
  attach(): () => void
}

export function createHandoff(deps: ControlDeps, transcripts: HandoffTranscripts, gone: GoneWaiters): Handoff {
  const favorites = new HandoffFavorites(deps)
  const all = { ...deps, transcripts, gone, favorites }
  const flow = new HandoffFlow(all)
  return {
    actions: { 'session.handoff': flow.action() },
    extension: { offer: (conversationId) => closedOffer(all, conversationId) },
    attach: () => favorites.attach(),
  }
}
