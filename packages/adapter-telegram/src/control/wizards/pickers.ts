import type { DashboardState } from '@scherff/sdk'
import type { Machine } from './accounts'
import type { FlowName, StepButton, Wizards } from './flow'

export function onlineMachines(state: DashboardState): Machine[] {
  return state.machines.filter((machine) => machine.online)
}

export function pickMachine(wizards: Wizards, flow: FlowName, machines: Machine[], messageId: number | undefined): Promise<number> {
  const rows: StepButton[][] = machines.map((machine) => [
    { text: wizards.plain('wizard.machine_button', { name: machine.name }), step: { kind: 'machine', flow, machineId: machine.id } },
  ])
  return wizards.show(messageId, wizards.html('wizard.pick_machine'), rows)
}

export async function showFolders(wizards: Wizards, flow: FlowName, machine: Machine, messageId: number | undefined): Promise<number> {
  const several = (await wizards.state()).machines.length > 1
  const html = several ? wizards.html('wizard.pick_dir_on', { machine: machine.name }) : wizards.html('wizard.pick_dir')
  const rows: StepButton[][] = machine.favorites.map((favorite) => [
    { text: wizards.plain('wizard.folder_button', { label: favorite.label }), step: { kind: 'folder', flow, machineId: machine.id, path: favorite.path } },
  ])
  return wizards.show(messageId, html, rows)
}

export function launchableProviders(machine: Machine): Machine['providers'] {
  return machine.providers
}

export async function askProvider(wizards: Wizards, flow: FlowName, machine: Machine, path: string, messageId: number | undefined): Promise<number> {
  const rows: StepButton[][] = launchableProviders(machine).map((provider) => [
    { text: provider.label, step: { kind: 'provider', flow, machineId: machine.id, path, provider: provider.id } },
  ])
  return wizards.show(messageId, wizards.html('wizard.pick_provider'), rows)
}
