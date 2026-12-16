import { OK } from '../input/common'
import type { ActionHandler } from '../input/common'
import { isRefusal, maskedReason, target } from './common'
import type { ControlDeps } from './common'

export function repoAddAction(deps: ControlDeps): ActionHandler<'repo.add'> {
  return async (action) => {
    const machine = await target(deps, action.machineId)
    if (isRefusal(machine)) return machine
    const { label, repo } = action
    await deps.chat.notice('cloning', { label, name: machine.name })
    deps.tracker.track(
      (async () => {
        try {
          await deps.links.command(machine.id, 'repoAdd', { label, repo })
          await deps.chat.notice('repo_added', { label, name: machine.name }, { notify: true })
        } catch (e) {
          deps.log('control')(e)
          await deps.chat.notice('repo_failed', { label, error: maskedReason(e) }, { notify: true })
        }
      })(),
    )
    return OK
  }
}
