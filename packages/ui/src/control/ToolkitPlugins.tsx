import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { data as shown, perform, sourceOf, ui } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { Choice } from '../flows/Choice'
import { Field } from '../flows/Dialog'
import { useConfirm } from '../list/Ask'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { PluginContents, PluginMarket } from './ToolkitPluginDraft'
import { Chip, Dbtn } from './parts'

type Panel = NonNullable<NonNullable<DashboardState['toolkit']>['plugins']>
type Machine = DashboardState['machines'][number]
type Installed = Panel['installed'][number]

function Row({ plugin, reader }: { plugin: Installed; reader: Machine | undefined }): React.JSX.Element {
  const session = useSession()
  const confirm = useConfirm()
  const { source } = plugin
  return (
    <View testID="plugin-row" {...data({ id: plugin.id })} style={styles.box}>
      <View style={styles.head}>
        <Txt style={styles.name}>{shown(plugin.name)}</Txt>
        {plugin.version === undefined ? null : <Chip>{shown(plugin.version)}</Chip>}
        <Chip testID="plugin-counts">{ui('plug.counts', { parts: plugin.parts.length, servers: plugin.servers.length })}</Chip>
      </View>
      <Txt style={styles.note}>{shown(source.url)}</Txt>
      <View style={styles.actions}>
        {reader === undefined ? null : (
          <Dbtn
            small
            testID="plugin-update"
            label={ui('plug.check_update')}
            onPress={() => perform(session, { type: 'toolkitPlugin.read', machineId: reader.id, source })}
          />
        )}
        <Dbtn
          small
          danger
          testID="plugin-remove"
          label={ui('plug.remove')}
          onPress={async () => {
            if (!(await confirm(ui('plug.remove_confirm', { name: plugin.name }), ui('plug.remove')))) return
            await perform(session, { type: 'toolkitPlugin.remove', id: plugin.id, confirm: true })
          }}
        />
      </View>
    </View>
  )
}

function AddForm({ readers, close }: { readers: Machine[]; close: () => void }): React.JSX.Element {
  const session = useSession()
  const [address, setAddress] = useState('')
  const [picked, setPicked] = useState(readers[0]?.id ?? '')
  const [invalid, setInvalid] = useState(false)
  const read = async (): Promise<void> => {
    const source = sourceOf(address)
    setInvalid(source === undefined)
    if (source === undefined) return
    if (await perform(session, { type: 'toolkitPlugin.read', machineId: picked, source })) close()
  }
  return (
    <View testID="plugin-form" style={styles.form}>
      <Txt style={styles.note}>{ui('plug.address')}</Txt>
      <Field testID="plugin-address" value={address} autoCapitalize="none" spellCheck={false} onChangeText={setAddress} style={styles.field} />
      {invalid ? (
        <Txt testID="plugin-error" role="alert" style={styles.error}>
          {ui('plug.invalid_address')}
        </Txt>
      ) : null}
      {readers.length < 2 ? null : (
        <Choice
          id="plugin-machine"
          label={ui('new.machine')}
          options={readers.map((machine) => ({ value: machine.id, label: machine.name }))}
          value={picked}
          onChange={setPicked}
        />
      )}
      <Txt style={styles.note}>{ui('plug.trust')}</Txt>
      <View style={styles.actions}>
        <Dbtn small testID="plugin-read" label={ui('plug.read')} disabled={address.trim() === ''} onPress={read} style={styles.primary} />
        <Dbtn small testID="plugin-close" label={ui('plug.cancel')} onPress={close} />
      </View>
    </View>
  )
}

function Draft({ draft }: { draft: NonNullable<Panel['draft']> }): React.JSX.Element {
  const session = useSession()
  const { market, plugin, source } = draft
  return (
    <View testID="plugin-draft" {...data({ state: draft.state })} style={styles.box}>
      {draft.state === 'reading' ? <Txt testID="plugin-reading">{ui('plug.reading', { url: source.plugin ?? source.url })}</Txt> : null}
      {market === undefined ? null : <PluginMarket draft={draft} market={market} />}
      {plugin === undefined ? null : <PluginContents key={`${plugin.origin.url} ${plugin.origin.commit} ${plugin.name}`} draft={draft} plugin={plugin} />}
      {draft.state === 'applying' ? null : (
        <View style={styles.actions}>
          <Dbtn small testID="plugin-cancel" label={ui('plug.cancel')} onPress={() => perform(session, { type: 'toolkitPlugin.cancel' })} />
        </View>
      )}
    </View>
  )
}

export function ToolkitPlugins({ dashboard, panel }: { dashboard: DashboardState; panel: Panel }): React.JSX.Element {
  const [adding, setAdding] = useState(false)
  const able = dashboard.machines.filter((machine) => machine.online && machine.toolkitPlugins === true)
  const readers = [...able].sort((a, b) => Number(b.memory?.state === 'synced') - Number(a.memory?.state === 'synced'))
  return (
    <View testID="plugins">
      <Txt style={styles.heading}>{ui('plug.title')}</Txt>
      <Txt style={styles.note}>{ui('plug.intro')}</Txt>
      {panel.installed.map((plugin) => (
        <Row key={plugin.id} plugin={plugin} reader={panel.draft === undefined ? readers[0] : undefined} />
      ))}
      {panel.draft === undefined ? null : <Draft draft={panel.draft} />}
      {readers.length === 0 ? (
        <Txt testID="plugin-no-machine" style={styles.note}>
          {ui('plug.no_machine')}
        </Txt>
      ) : null}
      {adding && panel.draft === undefined ? (
        <AddForm
          readers={readers}
          close={() => {
            setAdding(false)
          }}
        />
      ) : null}
      {adding || panel.draft !== undefined || readers.length === 0 ? null : (
        <View style={styles.actions}>
          <Dbtn
            small
            testID="plugin-add"
            label={ui('plug.add')}
            onPress={() => {
              setAdding(true)
            }}
          />
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  heading: { fontSize: 13, lineHeight: 17.0625, fontWeight: '600', color: tokens.color.accentL, marginTop: 14, marginBottom: 4 },
  box: { backgroundColor: tokens.color.field, borderRadius: 12, padding: 12, gap: 6, marginTop: 6, maxWidth: 600 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  name: { fontWeight: '500', flexShrink: 1, minWidth: 0 },
  note: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, flexShrink: 1, minWidth: 0, maxWidth: 600 },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 6 },
  form: { gap: 8, marginTop: 10, maxWidth: 600 },
  field: { maxWidth: 600 },
  error: { color: tokens.color.err, fontSize: 14, lineHeight: 18.375 },
  primary: { backgroundColor: tokens.color.accent },
})
