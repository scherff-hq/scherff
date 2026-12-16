import { sameRemote } from '@scherff/protocol'
import { t } from '@scherff/sdk'
import type { DashboardState } from '@scherff/sdk'
import { escapeHtml } from '../../render/html'
import type { Machine } from './accounts'
import type { AddressPrompt, Step, StepButton, Wizards } from './flow'

const REPO_PART = /^(?![-.])[A-Za-z0-9._-]+$/
const GITHUB_ADDRESS = /^(?:git@github\.com:|https:\/\/github\.com\/)([^/]+)\/([^/]+)$/

interface RepoOption {
  label: string
  repo: string
}

function githubRepoName(address: string): string | undefined {
  const match = GITHUB_ADDRESS.exec(address)
  if (match === null) return undefined
  const name = (match[2] ?? '').replace(/\.git$/, '')
  return REPO_PART.test(match[1] ?? '') && REPO_PART.test(name) ? name : undefined
}

function has(list: { repo?: string | undefined }[], repo: string): boolean {
  return list.some((entry) => entry.repo !== undefined && sameRemote(entry.repo, repo))
}

function optionsFor(state: DashboardState, target: Machine): RepoOption[] {
  const out: RepoOption[] = []
  for (const machine of state.machines) {
    if (machine.id === target.id) continue
    for (const favorite of machine.favorites) {
      if (favorite.repo === undefined || githubRepoName(favorite.repo) === undefined) continue
      if (has(target.favorites, favorite.repo) || has(out, favorite.repo)) continue
      out.push({ label: favorite.label, repo: favorite.repo })
    }
  }
  return out
}

export async function showRepos(wizards: Wizards, machine: Machine, messageId: number | undefined): Promise<void> {
  const options = optionsFor(await wizards.state(), machine)
  const rows: StepButton[][] = [
    ...options.map((option) => [{ text: option.label, step: { kind: 'repo' as const, machineId: machine.id, label: option.label, repo: option.repo } }]),
    [{ text: wizards.plain('wizard.type_address'), step: { kind: 'type', machineId: machine.id } }],
  ]
  await wizards.show(messageId, wizards.html('wizard.pick_repo'), rows)
}

async function addRepo(wizards: Wizards, machineId: string, label: string, repo: string): Promise<string | undefined> {
  const result = await wizards.run({ type: 'repo.add', machineId, label, repo })
  if (!result.ok) return wizards.toast(result)
  await wizards.finish()
  return undefined
}

export async function pickRepo(wizards: Wizards, step: Step): Promise<string | undefined> {
  const { machineId, label, repo } = step
  if (machineId === undefined || label === undefined || repo === undefined) return wizards.refusal({ ok: false, code: 'action_stale' })
  return addRepo(wizards, machineId, label, repo)
}

export async function askAddress(wizards: Wizards, machineId: string, messageId: number | undefined): Promise<void> {
  await wizards.show(messageId, wizards.html('wizard.address_prompt'), [])
  wizards.expect({ kind: 'address', machineId })
}

export async function addressTyped(wizards: Wizards, prompt: AddressPrompt, text: string): Promise<void> {
  const repo = text.trim()
  const label = githubRepoName(repo)
  if (label === undefined) {
    await wizards.say(escapeHtml(t(wizards.deps.locale, 'repo_invalid_address')))
    await wizards.finish()
    return
  }
  const failed = await addRepo(wizards, prompt.machineId, label, repo)
  if (failed !== undefined) {
    await wizards.say(escapeHtml(failed))
    await wizards.finish()
  }
}
