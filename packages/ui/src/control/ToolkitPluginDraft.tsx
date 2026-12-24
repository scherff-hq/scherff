import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { canTake, data as shown, firstChoice, partKey, perform, ui } from '@scherff/client'
import type { PluginPart } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { Field } from '../flows/Dialog'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { Chip, Dbtn } from './parts'

type Draft = NonNullable<NonNullable<NonNullable<DashboardState['toolkit']>['plugins']>['draft']>
type Plugin = NonNullable<Draft['plugin']>
type Server = Plugin['servers'][number]

const SHOWN_MAX = 30
const KINDS = { skill: 'plug.kind_skill', command: 'plug.kind_command', agent: 'plug.kind_agent' } as const
const PART_STATES = { same: 'plug.state_same', update: 'plug.state_update', changed: 'plug.state_changed', clash: 'plug.state_clash' } as const
const SERVER_STATES = { have: 'plug.state_have', taken: 'plug.state_clash' } as const

export function PluginMarket({ draft, market }: { draft: Draft; market: NonNullable<Draft['market']> }): React.JSX.Element {
  const session = useSession()
  const [query, setQuery] = useState('')
  const wanted = query.trim().toLowerCase()
  const found = market.plugins.filter((plugin) => `${plugin.name} ${plugin.description}`.toLowerCase().includes(wanted))
  return (
    <>
      <Txt style={styles.note}>{ui('plug.search', { name: market.name })}</Txt>
      <Field testID="plugin-search" value={query} autoCapitalize="none" spellCheck={false} onChangeText={setQuery} style={styles.search} />
      {found.length === 0 ? <Txt style={styles.note}>{ui('plug.none')}</Txt> : null}
      {found.slice(0, SHOWN_MAX).map((plugin) => (
        <View key={plugin.name} testID="plugin-offer" {...data({ name: plugin.name })} style={styles.offer}>
          <View style={styles.texts}>
            <Txt style={styles.name}>{shown(plugin.name)}</Txt>
            <Txt style={styles.note}>{plugin.supported ? shown(plugin.description) : ui('plug.unsupported_source')}</Txt>
          </View>
          {plugin.supported ? (
            <Dbtn
              small
              testID="plugin-open"
              label={ui('plug.read')}
              onPress={() => perform(session, { type: 'toolkitPlugin.read', machineId: draft.machineId, source: { ...draft.source, plugin: plugin.name } })}
            />
          ) : null}
        </View>
      ))}
      {found.length <= SHOWN_MAX ? null : (
        <Txt testID="plugin-more" style={styles.note}>
          {ui('plug.more', { count: found.length - SHOWN_MAX })}
        </Txt>
      )}
    </>
  )
}

interface TickProps {
  id: string
  title: string
  chip: string
  notes: string[]
  on: boolean
  enabled: boolean
  toggle: () => void
}

function Tick({ id, title, chip, notes, on, enabled, toggle }: TickProps): React.JSX.Element {
  return (
    <Pressable
      testID="plugin-part"
      role="checkbox"
      aria-checked={on}
      aria-disabled={!enabled}
      disabled={!enabled}
      {...data({ id, on: String(on) })}
      onPress={toggle}
      style={[styles.tick, !enabled && styles.off]}
    >
      <View style={[styles.square, on && styles.squareOn]}>{on ? <Icon name="check" size={12} color={tokens.color.onAccent} /> : null}</View>
      <View style={styles.texts}>
        <View style={styles.head}>
          <Txt style={styles.name}>{shown(title)}</Txt>
          <Chip>{shown(chip)}</Chip>
        </View>
        {notes.map((note) => (
          <Txt key={note} style={styles.note}>
            {shown(note)}
          </Txt>
        ))}
      </View>
    </Pressable>
  )
}

function partNotes(part: PluginPart): string[] {
  const state = part.reason === undefined ? undefined : ui(`plug.why_${part.reason}`)
  const known = part.state === 'new' || part.state === 'unsupported' ? undefined : ui(PART_STATES[part.state])
  return [part.description, state ?? known].filter((note) => note !== undefined)
}

function serverNotes(server: Server): string[] {
  const why = server.reason === undefined ? undefined : ui(`plug.why_${server.reason}`)
  const known = server.state === 'have' || server.state === 'taken' ? ui(SERVER_STATES[server.state]) : undefined
  const unset = server.unset.length === 0 ? undefined : ui('plug.unset', { names: server.unset.join(', ') })
  return [server.target === '' ? undefined : server.target, why ?? known, unset].filter((note) => note !== undefined)
}

function About({ plugin }: { plugin: Plugin }): React.JSX.Element {
  return (
    <>
      <View style={styles.head}>
        <Txt testID="plugin-name" style={styles.name}>
          {shown(plugin.name)}
        </Txt>
        {plugin.version === undefined ? null : <Chip>{shown(plugin.version)}</Chip>}
      </View>
      {plugin.description === undefined ? null : <Txt style={styles.note}>{shown(plugin.description)}</Txt>}
      <Txt style={styles.note}>{shown(`${plugin.origin.url} · ${plugin.origin.commit.slice(0, 7)}`)}</Txt>
    </>
  )
}

function Servers({ servers, ticked, toggle }: { servers: Server[]; ticked: Server[]; toggle: (name: string) => void }): React.JSX.Element {
  return (
    <>
      {servers.length === 0 ? null : <Txt style={styles.label}>{ui('plug.servers')}</Txt>}
      {servers.map((server) => (
        <Tick
          key={server.name}
          id={`server ${server.name}`}
          title={server.name}
          chip={ui(server.kind === 'stdio' ? 'toolkit.kind_stdio' : 'toolkit.kind_remote')}
          notes={serverNotes(server)}
          on={ticked.includes(server)}
          enabled={server.state === 'new'}
          toggle={() => {
            toggle(server.name)
          }}
        />
      ))}
    </>
  )
}

function Outcome({ ignored, updating }: { ignored: string[]; updating: boolean }): React.JSX.Element {
  return (
    <>
      {ignored.length === 0 ? null : (
        <Txt testID="plugin-ignored" style={styles.note}>
          {ui('plug.ignored', { names: ignored.join(', ') })}
        </Txt>
      )}
      {updating ? <Txt style={styles.note}>{ui('plug.drop_hint')}</Txt> : null}
    </>
  )
}

const flipped = (list: string[], item: string): string[] => (list.includes(item) ? list.filter((other) => other !== item) : [...list, item])

export function PluginContents({ draft, plugin }: { draft: Draft; plugin: Plugin }): React.JSX.Element {
  const session = useSession()
  const [chosen, setChosen] = useState(() => firstChoice(draft))
  const updating = draft.id !== undefined
  const files = draft.files === 'ok'
  const parts = plugin.parts.filter((part) => files && canTake(part) && chosen.parts.includes(partKey(part)))
  const servers = plugin.servers.filter((server) => server.state === 'new' && chosen.servers.includes(server.name))
  const apply = () =>
    perform(session, {
      type: 'toolkitPlugin.apply',
      parts: parts.map(({ kind, name }) => ({ kind, name })),
      servers: servers.map((server) => server.name),
    })
  return (
    <>
      <About plugin={plugin} />
      {plugin.parts.length === 0 ? null : <Txt style={styles.label}>{ui('plug.parts')}</Txt>}
      {plugin.parts.length === 0 || draft.files === 'ok' ? null : (
        <Txt testID="plugin-files" style={styles.warn}>
          {ui(`plug.files_${draft.files}`)}
        </Txt>
      )}
      {plugin.parts.map((part) => (
        <Tick
          key={partKey(part)}
          id={partKey(part)}
          title={part.name}
          chip={ui(KINDS[part.kind])}
          notes={partNotes(part)}
          on={parts.includes(part)}
          enabled={files && canTake(part)}
          toggle={() => {
            setChosen((now) => ({ ...now, parts: flipped(now.parts, partKey(part)) }))
          }}
        />
      ))}
      <Servers
        servers={plugin.servers}
        ticked={servers}
        toggle={(name) => {
          setChosen((now) => ({ ...now, servers: flipped(now.servers, name) }))
        }}
      />
      <Outcome ignored={plugin.ignored} updating={updating} />
      <View style={styles.actions}>
        <Dbtn
          small
          testID="plugin-apply"
          label={ui(updating ? 'plug.apply_update' : 'plug.apply_new')}
          disabled={parts.length + servers.length === 0}
          pending={draft.state === 'applying'}
          onPress={apply}
          style={styles.primary}
        />
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  note: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, flexShrink: 1, minWidth: 0 },
  warn: { color: tokens.color.warn, fontSize: 13, lineHeight: 17.0625 },
  label: { fontSize: 13, lineHeight: 17.0625, fontWeight: '600', marginTop: 6 },
  name: { fontWeight: '500', flexShrink: 1, minWidth: 0 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  texts: { flex: 1, minWidth: 0, gap: 2 },
  offer: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  tick: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 8 },
  off: { opacity: 0.7 },
  search: { backgroundColor: tokens.color.search },
  square: { width: 18, height: 18, borderRadius: 5, borderWidth: 2, borderColor: tokens.color.dim, alignItems: 'center', justifyContent: 'center' },
  squareOn: { borderColor: tokens.color.accent, backgroundColor: tokens.color.accent },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 6 },
  primary: { backgroundColor: tokens.color.accent },
})
