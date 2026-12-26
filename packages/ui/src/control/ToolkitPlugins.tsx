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
import { Dbtn, Section } from './parts'
import { DetailRow } from './rows'

type Panel = NonNullable<NonNullable<DashboardState['toolkit']>['plugins']>
type Machine = DashboardState['machines'][number]
type Installed = Panel['installed'][number]

function Row({ plugin, reader }: { plugin: Installed; reader: Machine | undefined }): React.JSX.Element {
  const session = useSession()
  const confirm = useConfirm()
  const { source } = plugin
  return (
    <DetailRow
      testID="plugin-row"
      extra={{ id: plugin.id }}
      title={plugin.name}
      tag={plugin.version}
      note={ui('plug.counts', { parts: plugin.parts.length, servers: plugin.servers.length })}
    >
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
    </DetailRow>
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
      <Field testID="plugin-address" value={address} autoCapitalize="none" spellCheck={false} onChangeText={setAddress} />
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
  const add =
    adding || panel.draft !== undefined || readers.length === 0 ? undefined : (
      <Dbtn
        small
        testID="plugin-add"
        label={ui('plug.add')}
        onPress={() => {
          setAdding(true)
        }}
      />
    )
  return (
    <Section testID="plugins" title={ui('plug.title')} action={add}>
      <Txt style={styles.intro}>{ui('plug.intro')}</Txt>
      {adding && panel.draft === undefined ? (
        <AddForm
          readers={readers}
          close={() => {
            setAdding(false)
          }}
        />
      ) : null}
      {panel.draft === undefined ? null : <Draft draft={panel.draft} />}
      {panel.installed.map((plugin) => (
        <Row key={plugin.id} plugin={plugin} reader={panel.draft === undefined ? readers[0] : undefined} />
      ))}
      {readers.length === 0 ? (
        <Txt testID="plugin-no-machine" style={styles.note}>
          {ui('plug.no_machine')}
        </Txt>
      ) : null}
    </Section>
  )
}

const styles = StyleSheet.create({
  intro: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, marginBottom: 8 },
  box: { backgroundColor: tokens.color.field, borderRadius: 12, padding: 12, gap: 6, marginBottom: 10 },
  note: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, flexShrink: 1, minWidth: 0 },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 6 },
  form: { gap: 8, marginBottom: 12 },
  error: { color: tokens.color.err, fontSize: 14, lineHeight: 18.375 },
  primary: { backgroundColor: tokens.color.accent },
})
