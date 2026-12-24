import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { attempt, data as shown, ui } from '@scherff/client'
import type { Shown } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { Choice } from './Choice'
import { Field, Label } from './Dialog'
import { useAlive } from './useAlive'

const NAME_MAX = 60
const NO_SECRET = { name: '', value: '' }

type Machine = DashboardState['machines'][number]

interface Secret {
  name: string
  value: string
}

export interface OwnAgentForm {
  machines: Machine[]
  machineId: string | undefined
  name: string
  command: string
  secrets: Secret[]
  error: Shown | undefined
  busy: boolean
  ready: boolean
  setMachine: (id: string) => void
  setName: (name: string) => void
  setCommand: (command: string) => void
  setSecret: (at: number, secret: Secret) => void
  save: () => Promise<void>
}

export function ownAgentMachines(dashboard: DashboardState | undefined): Machine[] {
  return (dashboard?.machines ?? []).filter((machine) => machine.online && machine.ownAgents !== undefined)
}

const complete = ({ name, value }: Secret): boolean => (name.trim() === '') === (value === '')

export function useOwnAgentForm(onClose: () => void): OwnAgentForm {
  const session = useSession()
  const [machines] = useState(() => ownAgentMachines(session.state.dashboard))
  const [machineId, setMachine] = useState<string | undefined>(machines.length === 1 ? machines[0]?.id : undefined)
  const [name, setName] = useState('')
  const [command, setCommand] = useState('')
  const [secrets, setSecrets] = useState<Secret[]>([NO_SECRET])
  const [error, setError] = useState<Shown | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const alive = useAlive()
  const edit =
    <T,>(set: (value: T) => void) =>
    (next: T): void => {
      set(next)
      setError(undefined)
    }
  const ready = machineId !== undefined && name.trim() !== '' && command.trim() !== '' && secrets.every(complete)
  const save = async (): Promise<void> => {
    if (!ready || busy) return
    setBusy(true)
    const env = Object.fromEntries(secrets.filter((secret) => secret.value !== '').map((secret) => [secret.name.trim(), secret.value]))
    const failure = await attempt(session, { type: 'ownAgent.add', machineId, label: name.trim(), command: command.trim(), env })
    if (!alive.current) return
    setBusy(false)
    if (failure === undefined) onClose()
    else setError(failure.text)
  }
  return {
    machines,
    machineId,
    name,
    command,
    secrets,
    error,
    busy,
    ready,
    setMachine: edit(setMachine),
    setName: edit(setName),
    setCommand: edit(setCommand),
    setSecret: (at, secret) => {
      const next = secrets.map((old, index) => (index === at ? secret : old))
      edit(setSecrets)(next.every((entry) => entry.value !== '') ? [...next, NO_SECRET] : next)
    },
    save,
  }
}

function SecretRow({ secret, onChange }: { secret: Secret; onChange: (secret: Secret) => void }): React.JSX.Element {
  return (
    <View style={styles.secret}>
      <Field
        testID="oa-secret-name"
        style={styles.half}
        value={secret.name}
        placeholder={ui('own.secret_name')}
        autoCapitalize="none"
        spellCheck={false}
        onChangeText={(name) => {
          onChange({ ...secret, name })
        }}
      />
      <Field
        testID="oa-secret-value"
        style={styles.half}
        value={secret.value}
        placeholder={ui('own.secret_value')}
        secureTextEntry
        autoCapitalize="none"
        spellCheck={false}
        onChangeText={(value) => {
          onChange({ ...secret, value })
        }}
      />
    </View>
  )
}

export function OwnAgentFields({ form }: { form: OwnAgentForm }): React.JSX.Element {
  return (
    <>
      <Choice
        id="oa-machine"
        label={ui('new.machine')}
        options={form.machines.map((machine) => ({ value: machine.id, label: shown(machine.name) }))}
        value={form.machineId ?? ''}
        onChange={form.setMachine}
      />
      <Label>{shown(ui('models.form_name'))}</Label>
      <Field testID="oa-name" maxLength={NAME_MAX} value={form.name} onChangeText={form.setName} />
      <Label>{shown(ui('own.command'))}</Label>
      <Field testID="oa-command" value={form.command} autoCapitalize="none" spellCheck={false} onChangeText={form.setCommand} />
      <Txt style={styles.hint}>{ui('own.command_hint')}</Txt>
      {form.secrets.map((secret, at) => (
        <SecretRow
          key={at}
          secret={secret}
          onChange={(next) => {
            form.setSecret(at, next)
          }}
        />
      ))}
      <Txt style={styles.hint}>{ui('own.secrets_hint')}</Txt>
      {form.error === undefined ? null : (
        <Txt testID="oa-error" style={styles.error}>
          {form.error}
        </Txt>
      )}
    </>
  )
}

const styles = StyleSheet.create({
  secret: { flexDirection: 'row', gap: 8, marginTop: 8 },
  half: { flex: 1, minWidth: 0 },
  hint: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  error: { color: tokens.color.err, fontSize: 13, lineHeight: 17.0625 },
})
