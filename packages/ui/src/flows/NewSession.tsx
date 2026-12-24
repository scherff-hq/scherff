import { useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { data as shown, perform, performFor, select, serverAction, ui } from '@scherff/client'
import type { Machine, ServerConnection } from '@scherff/client'
import { useAppState, useSession } from '../session'
import { useTarget } from './Accounts'
import type { Target } from './Accounts'
import { Dialog, Field, FootButton, Label, onButton } from './Dialog'
import { FolderPicker } from './FolderPicker'
import { MachineChoice, SessionFields, favoriteOf, launchOf, machineOptions } from './MachineFields'
import { useAccountModel } from './ModelChoice'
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
  choice: ReturnType<typeof useAccountModel>
  server: ServerPick | undefined
  pick: ServerPick
}

function Fields({ machines, connections, target, folder, setFav, group, setGroup, name, setName, choice, server }: FieldsProps): React.JSX.Element {
  const places = [...machineOptions(machines), ...(connections.length === 0 ? [] : [{ value: SERVER, label: ui('server.choice') }])]
  return (
    <>
      {places.length > 1 || server !== undefined ? <MachineChoice target={target} options={places} setFav={setFav} /> : null}
      {server === undefined ? (
        <SessionFields target={target} folder={folder} setFav={setFav} choice={choice} />
      ) : (
        <ServerFields connections={connections} pick={server} />
      )}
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

function useForm(machines: Machine[], connections: ServerConnection[]) {
  const online = machines.find((entry) => entry.online)
  const target = useTarget(machines, online === undefined && connections.length > 0 ? SERVER : (online ?? machines[0])?.id)
  const [fav, setFav] = useState<string | undefined>(undefined)
  const [group, setGroup] = useState<string | undefined>(undefined)
  const [name, setName] = useState('')
  const folder = favoriteOf(target, fav)
  const choice = useAccountModel(target)
  const model = choice.api === undefined ? undefined : choice.model
  const pick = useServerPick(connections)
  const server = target.machineId === SERVER && connections.length > 0 ? pick : undefined
  const blocked = server === undefined ? folder === '' || (choice.api !== undefined && model === undefined) : server.model === undefined
  return { target, folder, setFav, group, setGroup, name, setName, choice, model, pick, server, blocked }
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
