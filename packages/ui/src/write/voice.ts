import { draftOf, saveDraft } from '@scherff/client'
import type { State } from '@scherff/client'
import type { VoiceRecorder } from '../host'
import type { Session } from '../session'
import type { ComposerControl } from './composer-control'
import { createVoiceControl, joinText } from './voice-control'
import type { VoiceComposer, VoiceControl } from './voice-control'

const open = new WeakMap<State, Map<string, ComposerControl>>()
const controls = new WeakMap<Session, VoiceControl>()

function composers(state: State): Map<string, ComposerControl> {
  let map = open.get(state)
  if (map === undefined) {
    map = new Map()
    open.set(state, map)
  }
  return map
}

export function registerComposer(state: State, tag: string, composer: ComposerControl): () => void {
  composers(state).set(tag, composer)
  return () => {
    const map = composers(state)
    if (map.get(tag) === composer) map.delete(tag)
  }
}

function composerFor(session: Session, conversationId: string): VoiceComposer {
  const { state, storage } = session
  return {
    append(text) {
      const live = composers(state).get(conversationId)
      if (live !== undefined && live.snapshot().kind !== 'edit') {
        live.change(joinText(live.snapshot().text, text))
        return
      }
      saveDraft(state, storage, conversationId, joinText(draftOf(state, conversationId), text))
    },
    submit() {
      const live = composers(state).get(conversationId)
      if (live !== undefined && live.snapshot().kind !== 'edit') live.submit()
    },
  }
}

export function voiceOf(session: Session, recorder: VoiceRecorder): VoiceControl {
  let control = controls.get(session)
  if (control === undefined) {
    control = createVoiceControl({
      client: session.api,
      recorder,
      composerFor: (conversationId) => composerFor(session, conversationId),
      isOpen: (conversationId) => composers(session.state).has(conversationId),
      storage: session.host.storage,
      now: Date.now,
      schedule: session.schedule,
      say: session.toast,
      locale: () => session.state.locale,
    })
    controls.set(session, control)
  }
  return control
}
