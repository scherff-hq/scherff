import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { data as shown, perform, toolkitDraftOf, toolkitEntryOf, ui } from '@scherff/client'
import type { ToolkitDraft, ToolkitField } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { Field } from '../flows/Dialog'
import { useConfirm } from '../list/Ask'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { ToolkitCheckLine } from './ToolkitCheckLine'
import { ToolkitMachine } from './ToolkitMachines'
import { ToolkitPlugins } from './ToolkitPlugins'
import { Chip, Dbtn, Section, listStyles } from './parts'
import { DetailRow } from './rows'

type Panel = NonNullable<DashboardState['toolkit']>
type Row = Panel['entries'][number]
type Machine = DashboardState['machines'][number]

const FORM_LABELS = { name: 'toolkit.form_name', url: 'toolkit.form_url', headers: 'toolkit.form_headers' } as const
const FIELDS: ToolkitField[] = ['name', 'url', 'headers']
const INVALID = { name: 'toolkit.invalid_name', url: 'toolkit.invalid_url', headers: 'toolkit.invalid_headers' } as const

function SecretLine({ row, field, name }: { row: Row; field: 'header' | 'env'; name: string }): React.JSX.Element {
  const session = useSession()
  const [value, setValue] = useState('')
  const isSet = row.set.includes(name)
  const send = (next: string) => perform(session, { type: 'toolkit.setSecret', id: row.entry.id, field, name, value: next })
  return (
    <View testID="toolkit-secret" {...data({ name, set: String(isSet) })} style={styles.secret}>
      <View style={styles.head}>
        <Txt style={styles.secretName}>{shown(name)}</Txt>
        <Chip testID="toolkit-secret-state">{ui(isSet ? 'toolkit.secret_set' : 'toolkit.secret_unset')}</Chip>
      </View>
      <View style={styles.entry}>
        <Field
          testID="toolkit-secret-value"
          value={value}
          onChangeText={setValue}
          autoCapitalize="none"
          secureTextEntry
          placeholder={ui('toolkit.secret_placeholder')}
          style={styles.input}
        />
        <Dbtn
          small
          testID="toolkit-secret-save"
          label={ui('toolkit.secret_save')}
          disabled={value === ''}
          onPress={async () => {
            await send(value)
            setValue('')
          }}
        />
        {isSet ? <Dbtn small danger testID="toolkit-secret-clear" label={ui('toolkit.secret_clear')} onPress={() => send('')} /> : null}
      </View>
    </View>
  )
}

function entryNote(row: Row, machines: Machine[]): { note: string | undefined; warn: boolean } {
  const names = row.entry.kind === 'remote' ? row.entry.headerNames : row.entry.envNames
  const state = row.check?.state
  if (state !== undefined && state !== 'ok' && state !== 'checking') return { note: ui(`toolkit.check_${state}`), warn: true }
  if (names.some((name) => !row.set.includes(name))) return { note: ui('toolkit.needs_value'), warn: true }
  if (machines.length === 0) return { note: undefined, warn: false }
  const ready = machines.filter((machine) => {
    const lines = (machine.toolkit?.entries ?? []).filter((line) => line.id === row.entry.id)
    return lines.length > 0 && lines.every((line) => line.state === 'written')
  }).length
  return { note: ui('toolkit.ready', { ready, total: machines.length }), warn: ready < machines.length }
}

function EntryRow({ row, machines, edit }: { row: Row; machines: Machine[]; edit: (row: Row) => void }): React.JSX.Element {
  const session = useSession()
  const confirm = useConfirm()
  const { entry } = row
  const names = entry.kind === 'remote' ? entry.headerNames : entry.envNames
  return (
    <DetailRow
      testID="toolkit-entry"
      extra={{ id: entry.id }}
      title={entry.name}
      tag={ui(entry.kind === 'remote' ? 'toolkit.kind_remote' : 'toolkit.kind_stdio')}
      {...entryNote(row, machines)}
    >
      <Txt testID="toolkit-target" style={styles.note}>
        {shown(entry.kind === 'remote' ? entry.upstreamUrl : [entry.command, ...entry.args].join(' '))}
      </Txt>
      {names.map((name) => (
        <SecretLine key={name} row={row} field={entry.kind === 'remote' ? 'header' : 'env'} name={name} />
      ))}
      {row.check === undefined ? null : <ToolkitCheckLine check={row.check} />}
      <View style={styles.actions}>
        {row.check === undefined ? null : (
          <Dbtn
            small
            testID="toolkit-check"
            label={ui('toolkit.check')}
            pending={row.check.state === 'checking'}
            onPress={() => perform(session, { type: 'toolkit.check', id: entry.id })}
          />
        )}
        {entry.kind === 'remote' ? (
          <Dbtn
            small
            testID="toolkit-edit"
            label={ui('toolkit.edit')}
            onPress={() => {
              edit(row)
            }}
          />
        ) : null}
        <Dbtn
          small
          danger
          testID="toolkit-remove"
          label={ui('toolkit.remove')}
          onPress={async () => {
            if (!(await confirm(ui('toolkit.remove_confirm', { name: entry.name }), ui('toolkit.remove')))) return
            await perform(session, { type: 'toolkit.remove', id: entry.id, confirm: true })
          }}
        />
      </View>
    </DetailRow>
  )
}

function Form({ panel, initial, close }: { panel: Panel; initial: ToolkitDraft; close: () => void }): React.JSX.Element {
  const session = useSession()
  const [draft, setDraft] = useState(initial)
  const [invalid, setInvalid] = useState<ToolkitField | undefined>(undefined)
  const save = async (): Promise<void> => {
    const entry = toolkitEntryOf(draft, new Set(panel.entries.map((row) => row.entry.id)))
    if ('field' in entry) {
      setInvalid(entry.field)
      return
    }
    setInvalid(undefined)
    const result = await perform(session, { type: 'toolkit.save', entry })
    if (result) close()
  }
  return (
    <View testID="toolkit-form" style={styles.form}>
      {FIELDS.map((field) => (
        <View key={field} style={styles.formRow}>
          <Txt style={styles.note}>{ui(FORM_LABELS[field])}</Txt>
          <Field
            testID={`toolkit-form-${field}`}
            value={draft[field]}
            autoCapitalize="none"
            onChangeText={(text) => {
              setDraft((now) => ({ ...now, [field]: text }))
            }}
          />
        </View>
      ))}
      {invalid === undefined ? null : (
        <Txt testID="toolkit-error" role="alert" style={styles.error}>
          {ui(INVALID[invalid])}
        </Txt>
      )}
      <View style={styles.actions}>
        <Dbtn small testID="toolkit-save" label={ui('toolkit.save')} onPress={save} style={styles.primary} />
        <Dbtn small testID="toolkit-cancel" label={ui('toolkit.cancel')} onPress={close} />
      </View>
    </View>
  )
}

export function ToolkitScreen({ dashboard }: { dashboard: DashboardState }): React.JSX.Element {
  const panel = dashboard.toolkit
  const [editing, setEditing] = useState<ToolkitDraft | undefined>(undefined)
  if (panel === undefined) return <></>
  const machines = dashboard.machines.filter((machine) => machine.toolkit !== undefined)
  const add =
    editing === undefined ? (
      <Dbtn
        small
        testID="toolkit-add"
        label={ui('toolkit.add')}
        onPress={() => {
          setEditing(toolkitDraftOf())
        }}
      />
    ) : undefined
  return (
    <View testID="toolkit" style={listStyles.page}>
      <Section title={ui('toolkit.servers')} action={add}>
        <Txt testID="toolkit-intro" style={styles.intro}>
          {ui('toolkit.intro')}
        </Txt>
        {panel.proxyBase === undefined ? (
          <Txt testID="toolkit-no-proxy" style={styles.warn}>
            {ui('toolkit.no_proxy')}
          </Txt>
        ) : null}
        {editing === undefined ? null : (
          <Form
            key={editing.id ?? 'new'}
            panel={panel}
            initial={editing}
            close={() => {
              setEditing(undefined)
            }}
          />
        )}
        {panel.entries.length === 0 ? <Txt style={styles.note}>{ui('toolkit.empty')}</Txt> : null}
        {panel.entries.map((row) => (
          <EntryRow
            key={row.entry.id}
            row={row}
            machines={machines}
            edit={(picked) => {
              if (picked.entry.kind === 'remote') setEditing(toolkitDraftOf(picked.entry))
            }}
          />
        ))}
      </Section>
      {panel.plugins === undefined ? null : <ToolkitPlugins dashboard={dashboard} panel={panel.plugins} />}
      <Section title={ui('toolkit.machines')}>
        {machines.length === 0 ? <Txt style={styles.note}>{ui('toolkit.no_machines')}</Txt> : null}
        {machines.map((machine) => (
          <ToolkitMachine key={machine.id} machine={machine} panel={panel} />
        ))}
      </Section>
    </View>
  )
}

const styles = StyleSheet.create({
  intro: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, marginBottom: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  note: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, flexShrink: 1, minWidth: 0 },
  warn: { color: tokens.color.warn, fontSize: 13, lineHeight: 17.0625 },
  secret: { gap: 4, marginTop: 4 },
  secretName: { fontSize: 13, lineHeight: 17.0625, fontWeight: '500', flexShrink: 1, minWidth: 0 },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 6 },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { flex: 1, minWidth: 0 },
  form: { gap: 8, marginBottom: 12 },
  formRow: { gap: 4 },
  error: { color: tokens.color.err, fontSize: 14, lineHeight: 18.375 },
  primary: { backgroundColor: tokens.color.accent },
})
