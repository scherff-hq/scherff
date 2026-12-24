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
import { Chip, Dbtn, Section } from './parts'

type Panel = NonNullable<DashboardState['toolkit']>
type Row = Panel['entries'][number]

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
      <Field
        testID="toolkit-secret-value"
        value={value}
        onChangeText={setValue}
        autoCapitalize="none"
        secureTextEntry
        placeholder={ui('toolkit.secret_placeholder')}
        style={styles.field}
      />
      <View style={styles.actions}>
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

function EntryRow({ row, edit }: { row: Row; edit: (row: Row) => void }): React.JSX.Element {
  const session = useSession()
  const confirm = useConfirm()
  const { entry } = row
  const names = entry.kind === 'remote' ? entry.headerNames : entry.envNames
  return (
    <View testID="toolkit-entry" {...data({ id: entry.id })} style={styles.entry}>
      <View style={styles.head}>
        <Txt style={styles.entryName}>{shown(entry.name)}</Txt>
        <Chip testID="toolkit-kind">{ui(entry.kind === 'remote' ? 'toolkit.kind_remote' : 'toolkit.kind_stdio')}</Chip>
      </View>
      <Txt testID="toolkit-target" style={styles.note}>
        {shown(entry.kind === 'remote' ? entry.upstreamUrl : [entry.command, ...entry.args].join(' '))}
      </Txt>
      {names.length === 0 ? null : <Txt style={styles.note}>{ui('toolkit.headers')}</Txt>}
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
    </View>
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
            style={styles.field}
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
  return (
    <Section testID="toolkit">
      <Txt testID="toolkit-intro" style={styles.intro}>
        {ui('toolkit.intro')}
      </Txt>
      {panel.proxyBase === undefined ? (
        <Txt testID="toolkit-no-proxy" style={styles.warn}>
          {ui('toolkit.no_proxy')}
        </Txt>
      ) : null}
      {panel.entries.length === 0 ? <Txt style={styles.note}>{ui('toolkit.empty')}</Txt> : null}
      {panel.entries.map((row) => (
        <EntryRow
          key={row.entry.id}
          row={row}
          edit={(picked) => {
            if (picked.entry.kind === 'remote') setEditing(toolkitDraftOf(picked.entry))
          }}
        />
      ))}
      {editing === undefined ? (
        <View style={styles.actions}>
          <Dbtn
            small
            testID="toolkit-add"
            label={ui('toolkit.add')}
            onPress={() => {
              setEditing(toolkitDraftOf())
            }}
          />
        </View>
      ) : (
        <Form
          key={editing.id ?? 'new'}
          panel={panel}
          initial={editing}
          close={() => {
            setEditing(undefined)
          }}
        />
      )}
      {panel.plugins === undefined ? null : <ToolkitPlugins dashboard={dashboard} panel={panel.plugins} />}
      <Txt style={styles.heading}>{ui('toolkit.machines')}</Txt>
      {machines.length === 0 ? <Txt style={styles.note}>{ui('toolkit.no_machines')}</Txt> : null}
      {machines.map((machine) => (
        <ToolkitMachine key={machine.id} machine={machine} panel={panel} />
      ))}
    </Section>
  )
}

const styles = StyleSheet.create({
  intro: { color: tokens.color.dim, fontSize: 14, lineHeight: 18.375, marginBottom: 10, maxWidth: 600 },
  heading: { fontSize: 13, lineHeight: 17.0625, fontWeight: '600', color: tokens.color.accentL, marginTop: 14, marginBottom: 4 },
  entry: { backgroundColor: tokens.color.field, borderRadius: 12, padding: 12, gap: 6, marginTop: 6, maxWidth: 600 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  entryName: { fontWeight: '500', flexShrink: 1, minWidth: 0 },
  note: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, flexShrink: 1, minWidth: 0 },
  warn: { color: tokens.color.warn, fontSize: 13, lineHeight: 17.0625, maxWidth: 600 },
  secret: { gap: 4, marginTop: 4 },
  secretName: { fontSize: 13, lineHeight: 17.0625, fontWeight: '500', flexShrink: 1, minWidth: 0 },
  field: { maxWidth: 600 },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 6 },
  form: { gap: 8, marginTop: 10, maxWidth: 600 },
  formRow: { gap: 4 },
  error: { color: tokens.color.err, fontSize: 14, lineHeight: 18.375 },
  primary: { backgroundColor: tokens.color.accent },
})
