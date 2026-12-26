import { useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { data as shown, perform, performFor, select, serverAction, ui } from '@scherff/client'
import type { Machine, ServerConnection } from '@scherff/client'
import { useAppState, useSession } from '../session'
import { ProviderChoice, useTarget } from './Accounts'
import type { Target } from './Accounts'
import { Dialog, Field, FootButton, Label, onButton } from './Dialog'
import { FolderPicker } from './FolderPicker'
import { MachineChoice, SessionFields, favoriteOf, launchOf, machineOptions } from './MachineFields'
import { useAccountModel } from './ModelChoice'
import { OpenRow, OpenRows, useOpenRow } from './OpenRow'
import type { AccountModelPick } from './ModelChoice'
import { ServerFields, useServerPick } from './ServerFields'
import type { ServerPick } from './ServerFields'
import { useSubmit } from './useSubmit'

const NAME_MAX = 80
const SERVER = 'server:'
const NO_CONNECTIONS: ServerConnection[] = []

interface StartInput {
  target: Target
  folder: string
  name: string
  group: string | undefined
  model: string | undefined
  server: ServerPick | undefined
}

function useStart({ target, folder, name, group, model, server }: StartInput): () => Promise<boolean> {
  const session = useSession()
  const trimmed = name.trim().slice(0, NAME_MAX)
  const named = trimmed === '' ? {} : { name: trimmed }
  return async () => {
    if (server === undefined) {
      return perform(session, { type: 'session.start', ...launchOf(target, folder, model), ...named }, group)
    }
    const payload = { connectionId: server.connection?.id, model: server.model, ...named }
    const started = await performFor(session, serverAction('start', payload), group)
    if (started?.conversationId !== undefined) select(session.state, started.conversationId)
    return started !== undefined
  }
}

interface FieldsProps {
  machines: Machine[]
  connections: ServerConnection[]
  target: Target
  folder: string
  setFav: Dispatch<SetStateAction<string | undefined>>
  group: string | undefined
  setGroup: Dispatch<SetStateAction<string | undefined>>
  name: string
  setName: (name: string) => void
  choice: AccountModelPick
  server: ServerPick | undefined
}

type DetailsProps = Pick<FieldsProps, 'group' | 'setGroup' | 'name' | 'setName'>

function Details({ group, setGroup, name, setName }: DetailsProps): React.JSX.Element {
  const folder = useAppState((state) => state.folders.find((entry) => entry.id === group)?.name)
  const { open, toggle } = useOpenRow('ns-details', false)
  const given = [name.trim(), folder ?? ''].filter((part) => part !== '').join(' · ')
  return (
    <OpenRow id="ns-details" label={ui('new.details')} value={given === '' ? ui('new.optional') : given} faint={given === ''} open={open} onToggle={toggle}>
      <Label>{shown(ui('new.name_label'))}</Label>
      <Field
        testID="ns-name"
        maxLength={NAME_MAX}
        value={name}
        placeholder={ui('new.name')}
        onChangeText={(text) => {
          setName(text.slice(0, NAME_MAX))
        }}
      />
      <FolderPicker id="ns-group" value={group} onChange={setGroup} />
    </OpenRow>
  )
}

function Fields({ machines, connections, target, folder, setFav, group, setGroup, name, setName, choice, server }: FieldsProps): React.JSX.Element {
  const places = [...machineOptions(machines), ...(connections.length === 0 ? [] : [{ value: SERVER, label: ui('server.choice') }])]
  return (
    <>
      {server === undefined ? <ProviderChoice prefix="ns" target={target} /> : null}
      <OpenRows>
        {server === undefined ? (
          <SessionFields target={target} places={places} folder={folder} setFav={setFav} choice={choice} />
        ) : (
          <>
            <MachineChoice target={target} options={places} setFav={setFav} />
            <ServerFields connections={connections} server={server} />
          </>
        )}
        <Details group={group} setGroup={setGroup} name={name} setName={setName} />
      </OpenRows>
    </>
  )
}

function useForm(machines: Machine[], connections: ServerConnection[]) {
  const online = machines.find((entry) => entry.online)
  const target = useTarget(machines, online === undefined && connections.length > 0 ? SERVER : (online ?? machines[0])?.id)
  const [fav, setFav] = useState<string | undefined>(undefined)
  const [group, setGroup] = useState<string | undefined>(undefined)
  const [name, setName] = useState('')
  const folder = favoriteOf(target, fav)
  const choice = useAccountModel(target)
  const { model } = choice
  const pick = useServerPick(connections)
  const server = target.machineId === SERVER && connections.length > 0 ? pick : undefined
  const blocked = server === undefined ? folder === '' || (target.connected && model === undefined) : server.model === undefined
  return { target, folder, setFav, group, setGroup, name, setName, choice, model, server, blocked }
}

export function NewSession({ onClose }: { onClose: () => void }): React.JSX.Element {
  const session = useSession()
  const [machines] = useState(() => session.state.dashboard?.machines ?? [])
  const connections = useAppState((state) => state.dashboard?.chat?.connections) ?? NO_CONNECTIONS
  const form = useForm(machines, connections)
  const { busy, start } = useSubmit(useStart(form), form.blocked, onClose)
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
          <FootButton testID="ns-start" label={ui('new.start')} onPress={start} primary disabled={form.blocked} busy={busy} />
        </>
      }
    >
      <Fields machines={machines} connections={connections} {...form} />
    </Dialog>
  )
}
