import { OK, refuse } from '../input/common'
import type { ActionHandlers } from '../input/common'
import type { ControlDeps } from './common'

export function settingsActions(deps: ControlDeps): ActionHandlers {
  return {
    'settings.mode': async (action) => {
      await deps.store.settings.setMode(action.mode)
      deps.refresh()
      return OK
    },
    'settings.mirror': async (action) => {
      await deps.store.settings.setMirror(action.level)
      deps.refresh()
      return OK
    },
    'settings.sync': async (action) => {
      if (deps.config.syncTimeoutSeconds === undefined) return refuse('action_stale')
      await deps.store.settings.setSyncOn(action.on)
      deps.refresh()
      return OK
    },
  }
}
