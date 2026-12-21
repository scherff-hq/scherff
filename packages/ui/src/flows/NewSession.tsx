import { useEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { StyleSheet } from 'react-native'
import { data as shown, perform, ui } from '@scherff/client'
import type { Machine } from '@scherff/client'
import { useAppState, useSession } from '../session'
import { connectionError } from '../control/Connections'
import { AccountChoice, ProviderChoice, useTarget } from './Accounts'
import type { Target } from './Accounts'
import { Choice } from './Choice'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { Dialog, Field, FootButton, Label, onButton } from './Dialog'
import { FolderPicker } from './FolderPicker'

const NAME_MAX = 80

interface StartInput {
  target: Target
  folder: string
  name: string
  group: string | undefined
  model: string | undefined
  onClose: () => void
}

function useStart({ target, folder, name, group, model, onClose }: StartInput): { busy: boolean; start: () => void } {
  const session = useSession()
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
    },
    [],
  )
  const start = (): void => {
    if (folder === '' || busy || (model === undefined && target.accounts.find((entry) => entry.id === target.accountId)?.api !== undefined)) return
    const trimmed = name.trim().slice(0, NAME_MAX)
    setBusy(true)
    void perform(
      session,
      {
        type: 'session.start',
        machineId: target.machineId,
        cwd: folder,
        ...(target.providerId === undefined ? {} : { provider: target.providerId }),
        ...(target.accountId === undefined ? {} : { accountId: target.accountId }),
        ...(model === undefined ? {} : { model }),
        ...(trimmed === '' ? {} : { name: trimmed }),
      },
      group,
    )
      .then((ok) => {
        if (ok) onClose()
      })
      .finally(() => {
        if (alive.current) setBusy(false)
      })
  }
  return { busy, start }
}

function useModel(target: Target): {
  api: NonNullable<Target['accounts'][number]['api']> | undefined
  model: string | undefined
  setModel: (id: string) => void
} {
  const [picked, setPicked] = useState<string | undefined>(undefined)
  const api = target.accounts.find((entry) => entry.id === target.accountId)?.api
  const model = api?.models.some((entry) => entry.id === picked) === true ? picked : api?.models[0]?.id
  return { api, model, setModel: setPicked }
}

function ModelChoice({
  api,
  model,
  setModel,
}: {
  api: NonNullable<ReturnType<typeof useModel>['api']>
  model: string | undefined
  setModel: (id: string) => void
}): React.JSX.Element {
  const locale = useAppState((state) => state.locale)
  return (
    <>
      {api.models.length === 0 ? null : (
        <Choice
          id="ns-model"
          label={ui('models.field')}
          options={api.models.map((entry) => ({ value: entry.id, label: entry.label === '' ? entry.id : entry.label }))}
          value={model ?? ''}
          onChange={setModel}
        />
      )}
      {model === undefined ? (
        <Txt testID="ns-no-models" style={styles.reason}>
          {shown(api.error === undefined ? ui('models.no_models') : `${ui('models.no_models')} (${connectionError(locale, api.error)})`)}
        </Txt>
      ) : null}
    </>
  )
}

interface FieldsProps {
  machines: Machine[]
  target: Target
  folder: string
  setFav: Dispatch<SetStateAction<string | undefined>>
  group: string | undefined
  setGroup: Dispatch<SetStateAction<string | undefined>>
  name: string
  setName: (name: string) => void
  choice: ReturnType<typeof useModel>
}

function Fields({ machines, target, folder, setFav, group, setGroup, name, setName, choice }: FieldsProps): React.JSX.Element {
  const favorites = target.machine?.favorites ?? []
  return (
    <>
      {machines.length > 1 ? (
        <Choice
          id="ns-machine"
          label={ui('new.machine')}
          options={machines.map((entry) => ({ value: entry.id, label: entry.online ? entry.name : `${entry.name} · ${ui('control.offline')}` }))}
          value={target.machineId}
          onChange={(id) => {
            target.pickMachine(id)
            setFav(undefined)
          }}
        />
      ) : null}
      <Choice
        id="ns-fav"
        label={ui('new.folder')}
        options={favorites.map((entry) => ({ value: entry.path, label: entry.label }))}
        value={folder}
        onChange={setFav}
      />
      <ProviderChoice prefix="ns" target={target} />
      <AccountChoice prefix="ns" target={target} keepSingle paidNote />
      {choice.api === undefined ? null : <ModelChoice api={choice.api} model={choice.model} setModel={choice.setModel} />}
      <FolderPicker id="ns-group" value={group} onChange={setGroup} />
      <Label>{shown(ui('new.name_label'))}</Label>
      <Field
        testID="ns-name"
        maxLength={NAME_MAX}
        value={name}
        placeholder={ui('new.name')}
        onChangeText={(text) => {
          setName(text.length > NAME_MAX ? text.slice(0, NAME_MAX) : text)
        }}
      />
    </>
  )
}

export function NewSession({ onClose }: { onClose: () => void }): React.JSX.Element {
  const session = useSession()
  const [machines] = useState(() => session.state.dashboard?.machines ?? [])
  const target = useTarget(machines, (machines.find((entry) => entry.online) ?? machines[0])?.id)
  const [fav, setFav] = useState<string | undefined>(undefined)
  const [group, setGroup] = useState<string | undefined>(undefined)
  const [name, setName] = useState('')
  const favorites = target.machine?.favorites ?? []
  const folder = favorites.some((entry) => entry.path === fav) ? (fav ?? '') : (favorites[0]?.path ?? '')
  const choice = useModel(target)
  const model = choice.api === undefined ? undefined : choice.model
  const { busy, start } = useStart({ target, folder, name, group, model, onClose })
  const blocked = choice.api !== undefined && model === undefined
  return (
    <Dialog
      testID="newses"
      title={ui('new.title')}
      onClose={onClose}
      focusLayer
      onEnter={(el) => {
        if (onButton(el)) return false
        start()
        return true
      }}
      foot={
        <>
          <FootButton testID="ns-cancel" label={ui('new.cancel')} onPress={onClose} />
          <FootButton testID="ns-start" label={ui('new.start')} onPress={start} primary disabled={folder === '' || blocked} busy={busy} />
        </>
      }
    >
      <Fields
        machines={machines}
        target={target}
        folder={folder}
        setFav={setFav}
        group={group}
        setGroup={setGroup}
        name={name}
        setName={setName}
        choice={choice}
      />
    </Dialog>
  )
}

const styles = StyleSheet.create({
  reason: { color: tokens.color.err, fontSize: 13, lineHeight: 17.0625 },
})
