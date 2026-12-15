import { ui } from '../i18n/ui'
import type { WebKey } from '../i18n/keys'
import type { Machine } from './machine-accounts'
import { githubRepoName, sameRemote } from './repo-address'
import { perform } from './session-actions'
import type { ActionEnv } from './session-actions'

export interface Button {
  text: string
  run: () => void
}

export interface Ctx {
  env: ActionEnv
  show: (text: string, buttons: Button[]) => void
  say: (key: WebKey) => void
  clear: () => void
  wait: () => () => void
  expectAddress: (machineId: string) => void
}

function known(list: { repo?: string | undefined }[], repo: string): boolean {
  return list.some((entry) => entry.repo !== undefined && sameRemote(entry.repo, repo))
}

function repoOptions(machines: Machine[], target: Machine): { label: string; repo: string }[] {
  const out: { label: string; repo: string }[] = []
  for (const machine of machines) {
    if (machine.id === target.id) continue
    for (const favorite of machine.favorites) {
      if (favorite.repo === undefined || githubRepoName(favorite.repo) === undefined) continue
      if (known(target.favorites, favorite.repo) || known(out, favorite.repo)) continue
      out.push({ label: favorite.label, repo: favorite.repo })
    }
  }
  return out
}

export function addRepo(ctx: Ctx, machine: Machine, label: string, repo: string): void {
  const done = ctx.wait()
  void perform(ctx.env, { type: 'repo.add', machineId: machine.id, label, repo }).then(done)
}

export function repoFlow(ctx: Ctx, machine: Machine): void {
  const options = repoOptions(ctx.env.state.dashboard?.machines ?? [], machine)
  ctx.show(ui('wizard.pick_repo'), [
    ...options.map((option) => ({
      text: option.label,
      run: () => {
        addRepo(ctx, machine, option.label, option.repo)
      },
    })),
    {
      text: ui('wizard.type_address'),
      run: () => {
        ctx.say('wizard.address_prompt')
        ctx.expectAddress(machine.id)
      },
    },
  ])
}
