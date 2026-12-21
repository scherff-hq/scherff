import { useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { attempt, data as shown, ui } from '@scherff/client'
import type { Shown } from '@scherff/client'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { Choice, Dot, RowButton } from './Choice'
import { Dialog, Field, FootButton, Label, onButton } from './Dialog'

const NAME_MAX = 60
const KIND = 'anthropic'

interface Machine {
  id: string
  name: string
}
type Result = { done: true } | { failed: Shown }

function MachineChoice({
  machines,
  chosen,
  results,
  toggle,
}: {
  machines: Machine[]
  chosen: string[]
  results: Record<string, Result>
  toggle: (id: string) => void
}): React.JSX.Element {
  return (
    <View testID="ac-machines-group" style={styles.group}>
      <Label>{shown(ui('models.form_machines'))}</Label>
      <View testID="ac-machines" style={styles.list}>
        {machines.map((machine) => {
          const result = results[machine.id]
          const on = chosen.includes(machine.id)
          return (
            <View key={machine.id} style={styles.machine}>
              <RowButton
                testID="choice"
                extra={{ id: machine.id }}
                on={on}
                chip
                onPress={() => {
                  toggle(machine.id)
                }}
              >
                <Dot on={on} />
                <Txt numberOfLines={1} style={styles.name}>
                  {shown(machine.name)}
                </Txt>
              </RowButton>
              {result === undefined ? null : (
                <Txt testID="ac-machine-state" {...data({ id: machine.id })} style={'done' in result ? styles.done : styles.failed}>
                  {'done' in result ? ui('models.saved') : result.failed}
                </Txt>
              )}
            </View>
          )
        })}
      </View>
    </View>
  )
}

interface Form {
  name: string
  key: string
  chosen: string[]
}

function useSave(form: Form, setKey: (key: string) => void, onClose: () => void) {
  const session = useSession()
  const [results, setResults] = useState<Record<string, Result>>({})
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
    },
    [],
  )
  const label = form.name.trim()
  const pending = form.chosen.filter((id) => !('done' in (results[id] ?? {})))
  const ready = label !== '' && form.key.trim() !== '' && pending.length > 0
  const save = async (): Promise<void> => {
    if (!ready || busy) return
    setBusy(true)
    let failed = false
    for (const machineId of pending) {
      const failure = await attempt(session, { type: 'connection.add', machineId, kind: KIND, label, key: form.key.trim() })
      if (!alive.current) return
      if (failure !== undefined) failed = true
      setResults((now) => ({ ...now, [machineId]: failure === undefined ? { done: true } : { failed: failure.text } }))
    }
    setBusy(false)
    if (failed) return
    setKey('')
    onClose()
  }
  return { results, busy, ready, save }
}

function Fields({ machines, form, results, set }: { machines: Machine[]; form: Form; results: Record<string, Result>; set: (change: Partial<Form>) => void }) {
  return (
    <>
      <Choice
        id="ac-kind"
        label={ui('models.form_kind')}
        options={[{ value: KIND, label: ui('models.kind_anthropic') }]}
        value={KIND}
        onChange={() => undefined}
      />
      <Label>{shown(ui('models.form_name'))}</Label>
      <Field
        testID="ac-name"
        maxLength={NAME_MAX}
        value={form.name}
        autoCapitalize="none"
        onChangeText={(name) => {
          set({ name })
        }}
      />
      <Label>{shown(ui('models.form_key'))}</Label>
      <Field
        testID="ac-key"
        value={form.key}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        spellCheck={false}
        onChangeText={(key) => {
          set({ key })
        }}
      />
      <MachineChoice
        machines={machines}
        chosen={form.chosen}
        results={results}
        toggle={(id) => {
          if ('done' in (results[id] ?? {})) return
          set({ chosen: form.chosen.includes(id) ? form.chosen.filter((entry) => entry !== id) : [...form.chosen, id] })
        }}
      />
    </>
  )
}

export function AddConnection({ onClose }: { onClose: () => void }): React.JSX.Element {
  const session = useSession()
  const [machines] = useState(() => (session.state.dashboard?.machines ?? []).filter((machine) => machine.online && machine.connections === true))
  const [form, setForm] = useState<Form>({ name: '', key: '', chosen: machines.length === 1 ? machines.map((machine) => machine.id) : [] })
  const { results, busy, ready, save } = useSave(
    form,
    (key) => {
      setForm((now) => ({ ...now, key }))
    },
    onClose,
  )
  return (
    <Dialog
      testID="addconnection"
      title={ui('models.form_title')}
      onClose={onClose}
      focusLayer
      onEnter={(el) => {
        if (onButton(el)) return false
        void save()
        return true
      }}
      foot={
        <>
          <FootButton testID="ac-cancel" label={ui('new.cancel')} onPress={onClose} />
          {machines.length === 0 ? null : (
            <FootButton
              testID="ac-save"
              label={ui('models.save')}
              onPress={() => {
                void save()
              }}
              primary
              disabled={!ready}
              busy={busy}
            />
          )}
        </>
      }
    >
      {machines.length === 0 ? (
        <Txt testID="ac-none" style={styles.hint}>
          {ui('models.no_machine')}
        </Txt>
      ) : (
        <Fields
          machines={machines}
          form={form}
          results={results}
          set={(change) => {
            setForm((now) => ({ ...now, ...change }))
          }}
        />
      )}
    </Dialog>
  )
}

const styles = StyleSheet.create({
  group: { flexShrink: 0 },
  list: { flexDirection: 'column', gap: 6, marginTop: 6 },
  machine: { flexDirection: 'column', gap: 2, alignItems: 'flex-start' },
  name: { minWidth: 0, flexShrink: 1 },
  hint: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  done: { color: tokens.color.live, fontSize: 13, lineHeight: 17.0625, paddingLeft: 10 },
  failed: { color: tokens.color.err, fontSize: 13, lineHeight: 17.0625, paddingLeft: 10 },
})
