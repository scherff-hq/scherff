import { useEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { data as shown, perform, ui } from '@scherff/client'
import type { Machine } from '@scherff/client'
import { useSession } from '../session'
import { AccountChoice, ProviderChoice, useTarget } from './Accounts'
import type { Target } from './Accounts'
import { Choice } from './Choice'
import { Dialog, Field, FootButton, Label, onButton } from './Dialog'
import { FolderPicker } from './FolderPicker'

const NAME_MAX = 80

interface StartInput {
  target: Target
  folder: string
  name: string
  group: string | undefined
  onClose: () => void
}

function useStart({ target, folder, name, group, onClose }: StartInput): { busy: boolean; start: () => void } {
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
    if (folder === '' || busy) return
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

interface FieldsProps {
  machines: Machine[]
  target: Target
  folder: string
  setFav: Dispatch<SetStateAction<string | undefined>>
  group: string | undefined
  setGroup: Dispatch<SetStateAction<string | undefined>>
  name: string
  setName: (name: string) => void
}

function Fields({ machines, target, folder, setFav, group, setGroup, name, setName }: FieldsProps): React.JSX.Element {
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
      <AccountChoice prefix="ns" target={target} keepSingle />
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
  const { busy, start } = useStart({ target, folder, name, group, onClose })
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
          <FootButton testID="ns-start" label={ui('new.start')} onPress={start} primary disabled={folder === ''} busy={busy} />
        </>
      }
    >
      <Fields machines={machines} target={target} folder={folder} setFav={setFav} group={group} setGroup={setGroup} name={name} setName={setName} />
    </Dialog>
  )
}
