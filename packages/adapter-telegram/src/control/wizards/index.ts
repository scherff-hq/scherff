import type { Machine } from './accounts'
import { Wizards } from './flow'
import type { FlowName, Handlers, Step, WizardDeps } from './flow'
import { askAccount, askName, nameExpired, nameTyped } from './new-session'
import { askProvider, launchableProviders, onlineMachines, pickMachine, showFolders } from './pickers'
import { addressTyped, askAddress, pickRepo, showRepos } from './repo'
import { resume, showPast } from './resume'

export { Wizards } from './flow'
export type { WizardDeps } from './flow'

function stale(wizards: Wizards): string {
  return wizards.refusal({ ok: false, code: 'action_stale' })
}

async function enter(wizards: Wizards, flow: FlowName, machine: Machine, messageId: number | undefined): Promise<string | undefined> {
  if (flow === 'repo') await showRepos(wizards, machine, messageId)
  else await showFolders(wizards, flow, machine, messageId)
  return undefined
}

async function begin(wizards: Wizards, flow: FlowName, messageId: number | undefined): Promise<string | undefined> {
  wizards.cancel()
  const machines = onlineMachines(await wizards.state())
  const [only] = machines
  if (only === undefined) return wizards.refusal({ ok: false, code: 'no_machine' })
  if (machines.length === 1) return enter(wizards, flow, only, messageId)
  await pickMachine(wizards, flow, machines, messageId)
  return undefined
}

async function withProvider(
  wizards: Wizards,
  machine: Machine,
  step: Step,
  provider: string | undefined,
  messageId: number | undefined,
): Promise<string | undefined> {
  if (step.path === undefined) return stale(wizards)
  if (step.flow === 'res') return showPast(wizards, machine, step.path, provider, messageId)
  return askName(wizards, machine, step.path, provider, messageId)
}

async function folder(wizards: Wizards, machine: Machine, step: Step, messageId: number | undefined): Promise<string | undefined> {
  if (step.path === undefined) return stale(wizards)
  const providers = launchableProviders(machine)
  if (providers.length > 1) {
    await askProvider(wizards, step.flow ?? 'new', machine, step.path, messageId)
    return undefined
  }
  return withProvider(wizards, machine, step, providers[0]?.id, messageId)
}

async function chosenProvider(wizards: Wizards, machine: Machine, step: Step, messageId: number | undefined): Promise<string | undefined> {
  if (!launchableProviders(machine).some((entry) => entry.id === step.provider)) return stale(wizards)
  return withProvider(wizards, machine, step, step.provider, messageId)
}

async function account(wizards: Wizards, machine: Machine, step: Step, messageId: number | undefined): Promise<string | undefined> {
  if (step.flow === 'res') return resume(wizards, machine, step, messageId)
  if (step.path === undefined) return stale(wizards)
  return askName(wizards, machine, step.path, step.provider, messageId, step.accountId)
}

async function onStep(wizards: Wizards, step: Step, messageId: number | undefined): Promise<string | undefined> {
  wizards.cancel()
  if (step.machineId === undefined) return stale(wizards)
  if (step.kind === 'repo') return pickRepo(wizards, step)
  const machine = (await wizards.state()).machines.find((entry) => entry.id === step.machineId && entry.online)
  if (machine === undefined) return wizards.refusal({ ok: false, code: 'offline' })
  if (step.kind === 'type') {
    await askAddress(wizards, machine.id, messageId)
    return undefined
  }
  if (step.kind === 'machine') return enter(wizards, step.flow ?? 'new', machine, messageId)
  if (step.kind === 'folder') return folder(wizards, machine, step, messageId)
  if (step.kind === 'provider') return chosenProvider(wizards, machine, step, messageId)
  if (step.kind === 'past') return resume(wizards, machine, step, messageId)
  if (step.kind === 'change') return step.path === undefined ? stale(wizards) : askAccount(wizards, machine, step.path, step.provider, messageId)
  return account(wizards, machine, step, messageId)
}

const handlers: Handlers = {
  begin,
  step: onStep,
  async typed(wizards, prompt, text) {
    if (prompt.kind === 'name') await nameTyped(wizards, prompt, text)
    else await addressTyped(wizards, prompt, text)
  },
  async expired(wizards, prompt) {
    if (prompt.kind === 'name') await nameExpired(wizards, prompt)
    else await wizards.finish()
  },
}

export function createWizards(deps: WizardDeps): Wizards {
  return new Wizards(deps, handlers)
}
