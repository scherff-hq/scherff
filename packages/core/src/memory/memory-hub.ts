import { MEMORY_DEFAULTS } from '@scherff/protocol'
import type { MemorySettings } from '@scherff/protocol'
import type { MemoryPanel } from '@scherff/sdk'
import type { ControlDeps } from '../control/common'
import { OK, failureOf, refuse } from '../input/common'
import type { ActionHandlers, Refusal } from '../input/common'
import type { HubRepo } from './hub-repo'
import { memoryActions } from './memory-actions'
import { hubRetired, loadMemorySettings, memoryPrompted, saveMemorySettings, setHubRetired, setMemoryPrompted } from './memory-store'

export class MemoryHub {
  constructor(
    private readonly deps: ControlDeps,
    private readonly repo: HubRepo,
  ) {}

  async start(): Promise<void> {
    this.repo.setReadOnly(await hubRetired(this.deps.store.settings))
    if (this.repo.gitAvailable && this.repo.exists()) await this.repo.ensure()
  }

  attach(): () => void {
    const failure = this.deps.log('memory')
    return this.deps.links.onMessage('hello', (machineId) => {
      this.send(machineId).catch(failure)
    })
  }

  async panel(): Promise<MemoryPanel> {
    const { settings } = this.deps.store
    const saved = await loadMemorySettings(settings)
    return {
      saved,
      defaults: MEMORY_DEFAULTS,
      prompt: saved === null && !(await memoryPrompted(settings)),
      hubGit: this.repo.gitAvailable,
      hubCopy: this.repo.exists(),
      hubRetired: await hubRetired(settings),
    }
  }

  broadcast(settings: MemorySettings | null): void {
    const { links } = this.deps
    this.deps
      .machines()
      .then((machines) => {
        for (const machine of machines) if (links.isOnline(machine.id)) links.memorySettings(machine.id, settings)
      })
      .catch(this.deps.log('memory'))
  }

  actions(): ActionHandlers {
    const { deps } = this
    return {
      'memory.save': async (action) => {
        const { settings } = action
        if (settings.source.kind === 'hub') {
          if (!this.repo.gitAvailable) return refuse('memory_hub_git_missing')
          if (await hubRetired(deps.store.settings)) return refuse('memory_hub_retired')
          await this.repo.ensure()
        }
        const handed = await this.handover(settings)
        if (handed !== 'none' && handed !== 'done') return handed
        await saveMemorySettings(deps.store.settings, settings)
        if (handed === 'done') {
          await setHubRetired(deps.store.settings, true)
          this.repo.setReadOnly(true)
        }
        this.broadcast(settings)
        deps.refresh()
        return OK
      },
      ...memoryActions(deps, this.repo),
      'memory.later': async () => {
        await setMemoryPrompted(deps.store.settings)
        deps.refresh()
        return OK
      },
    }
  }

  private async handover(next: MemorySettings): Promise<'none' | 'done' | Refusal> {
    const { deps } = this
    const saved = await loadMemorySettings(deps.store.settings)
    if (saved?.source.kind !== 'hub' || next.source.kind !== 'git') return 'none'
    if (await hubRetired(deps.store.settings)) return 'none'
    const { links } = deps
    const machines = await deps.machines()
    const carrier = machines.find((m) => links.isOnline(m.id) && links.supportsMemory(m.id) && links.memoryOf(m.id)?.state === 'synced')
    if (carrier === undefined) return refuse('memory_handover_no_machine')
    try {
      await links.command(carrier.id, 'memoryHandover', { url: next.source.url })
    } catch (e) {
      return failureOf(e, deps.log('memory'))
    }
    return 'done'
  }

  private async send(machineId: string): Promise<void> {
    this.deps.links.memorySettings(machineId, await loadMemorySettings(this.deps.store.settings))
  }
}
