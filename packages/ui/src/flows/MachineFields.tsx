import { ui } from '@scherff/client'
import type { Machine } from '@scherff/client'
import { AccountChoice, ProviderChoice } from './Accounts'
import type { Target } from './Accounts'
import { Choice } from './Choice'
import type { Option } from './Choice'
import { ModelChoice } from './ModelChoice'
import type { useAccountModel } from './ModelChoice'

export function machineOptions(machines: Machine[]): Option[] {
  return machines.map((entry) => ({ value: entry.id, label: entry.online ? entry.name : `${entry.name} · ${ui('control.offline')}` }))
}

export function launchOf(target: Target, folder: string, model: string | undefined) {
  return {
    machineId: target.machineId,
    cwd: folder,
    ...(target.providerId === undefined ? {} : { provider: target.providerId }),
    ...(target.accountId === undefined ? {} : { accountId: target.accountId }),
    ...(model === undefined ? {} : { model }),
  }
}

export function MachineChoice({ target, options, setFav }: { target: Target; options: Option[]; setFav: (path: undefined) => void }): React.JSX.Element {
  return (
    <Choice
      id="ns-machine"
      label={ui('new.machine')}
      options={options}
      value={target.machineId}
      onChange={(id) => {
        target.pickMachine(id)
        setFav(undefined)
      }}
    />
  )
}

export function favoriteOf(target: Target, picked: string | undefined): string {
  const favorites = target.machine?.favorites ?? []
  return favorites.some((entry) => entry.path === picked) ? (picked ?? '') : (favorites[0]?.path ?? '')
}

export function SessionFields({
  target,
  folder,
  setFav,
  choice,
}: {
  target: Target
  folder: string
  setFav: (path: string) => void
  choice: ReturnType<typeof useAccountModel>
}): React.JSX.Element {
  const favorites = target.machine?.favorites ?? []
  return (
    <>
      <Choice
        id="ns-fav"
        label={ui('new.folder')}
        options={favorites.map((entry) => ({ value: entry.path, label: entry.label }))}
        value={folder}
        onChange={setFav}
      />
      <ProviderChoice prefix="ns" target={target} />
      <AccountChoice prefix="ns" target={target} keepSingle paidNote />
      {choice.api === undefined ? null : <ModelChoice source={choice.api} model={choice.model} setModel={choice.setModel} empty={ui('models.no_models')} />}
    </>
  )
}
