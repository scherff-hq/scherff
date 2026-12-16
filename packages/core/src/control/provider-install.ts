import { refuse, OK } from '../input/common'
import type { ActionHandler } from '../input/common'
import { isRefusal, maskedReason, target } from './common'
import type { ControlDeps } from './common'

const keyOf = (machineId: string, provider: string): string => `${machineId}\u0000${provider}`

export class ProviderInstalls {
  private readonly running = new Set<string>()

  constructor(private readonly deps: ControlDeps) {}

  installing(machineId: string): string[] {
    return [...this.running].flatMap((key) => {
      const [machine, provider] = key.split('\u0000')
      return machine === machineId && provider !== undefined ? [provider] : []
    })
  }

  action(): ActionHandler<'provider.install'> {
    return async (action) => {
      const { deps } = this
      const machine = await target(deps, action.machineId)
      if (isRefusal(machine)) return machine
      const offered = deps.links.installableOf(machine.id).find((p) => p.id === action.provider)
      if (offered === undefined) return refuse('provider_not_installable', { provider: action.provider, machine: machine.name })
      const key = keyOf(machine.id, offered.id)
      if (this.running.has(key)) return OK
      this.running.add(key)
      deps.refresh()
      deps.tracker.track(
        (async () => {
          try {
            await deps.chat.notice('installing', { provider: offered.label, name: machine.name })
            await deps.links.command(machine.id, 'providerInstall', { provider: offered.id })
            await deps.chat.notice('provider_installed', { provider: offered.label, name: machine.name }, { notify: true })
          } catch (e) {
            deps.log('control')(e)
            await deps.chat.notice('provider_install_error', { provider: offered.label, error: maskedReason(e) }, { notify: true })
          } finally {
            this.running.delete(key)
            deps.refresh()
          }
        })(),
      )
      return OK
    }
  }
}
