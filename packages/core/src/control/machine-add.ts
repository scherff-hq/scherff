import { refuse } from '../input/common'
import type { ActionHandler } from '../input/common'
import type { MachineRegistry } from '../wire/machine-registry'
import type { ControlDeps } from './common'

export function machineAddAction(
  deps: Pick<ControlDeps, 'refresh' | 'log' | 'config'>,
  registry: Pick<MachineRegistry, 'add' | 'list'>,
): ActionHandler<'machine.add'> {
  return async (action) => {
    try {
      if ((await registry.list()).some((machine) => machine.name === action.name)) return refuse('machine_exists', { name: action.name })
      const issued = await registry.add(action.name)
      deps.refresh()
      return {
        ok: true,
        issued: {
          machineId: issued.id,
          token: issued.token,
          agentPath: deps.config.agent.path,
          ...(deps.config.agent.url === undefined ? {} : { agentUrl: deps.config.agent.url }),
        },
      }
    } catch (e) {
      deps.log('control')(e)
      return refuse('invalid_command', { field: 'name' })
    }
  }
}
