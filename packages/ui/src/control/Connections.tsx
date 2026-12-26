import { StyleSheet, View } from 'react-native'
import { data as shown, notice, perform, ui } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { NOTICE_CODES } from '@scherff/sdk/browser'
import type { Locale, NoticeCode } from '@scherff/sdk/browser'
import { Box, RowButton } from '../flows/Choice'
import { useConfirm } from '../list/Ask'
import { useAppState, useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { ConnectionChecks, JevKey } from './Checks'
import { Dbtn, None, Section } from './parts'
import { Actions, More, Tag, useMore } from './rows'

type Machine = DashboardState['machines'][number]
type Account = Machine['accounts'][string][number]
type Api = NonNullable<Account['api']>
type Panel = NonNullable<DashboardState['connections']>[number]

interface Entry {
  machine: Machine
  provider: string
  account: Account
  api: Api
}

function entriesOf(dashboard: DashboardState): Entry[] {
  return dashboard.machines.flatMap((machine) =>
    Object.entries(machine.accounts).flatMap(([provider, accounts]) =>
      accounts.flatMap((account) => (account.api === undefined ? [] : [{ machine, provider, account, api: account.api }])),
    ),
  )
}

function machineOnly(dashboard: DashboardState): Entry[] {
  return entriesOf(dashboard).filter((entry) => entry.api.hub !== true)
}

export function keyCount(dashboard: DashboardState): number {
  return (dashboard.connections?.length ?? 0) + machineOnly(dashboard).length
}

export function connectionError(locale: Locale, code: string): string {
  return (NOTICE_CODES as readonly string[]).includes(code) ? notice(locale, code as NoticeCode) : ui('models.error_unknown')
}

const KIND_LABELS: Record<string, 'models.kind_anthropic' | 'models.kind_gemini' | 'models.kind_openai'> = {
  anthropic: 'models.kind_anthropic',
  gemini: 'models.kind_gemini',
  openai: 'models.kind_openai',
}

function kindLabel(kind: string): string {
  const key = Object.hasOwn(KIND_LABELS, kind) ? KIND_LABELS[kind] : undefined
  return key === undefined ? kind : ui(key)
}

function supports(machine: Machine, kind: string): boolean {
  return machine.hubConnections === true && (machine.connectionKinds ?? ['anthropic']).includes(kind)
}

function Head({ label, api, count, onRemove }: { label: string; api: string; count: number | undefined; onRemove: () => unknown }): React.JSX.Element {
  const more = useMore()
  return (
    <>
      <View style={styles.head}>
        <Txt testID="connection-label" numberOfLines={1} style={styles.label}>
          {shown(label)}
        </Txt>
        <Tag testID="connection-kind">{shown(kindLabel(api))}</Tag>
        {count === undefined ? null : <Tag testID="connection-count">{ui('models.count', { count })}</Tag>}
        <View style={styles.space} />
        <More name={label} open={more.open} onPress={more.toggle} />
      </View>
      {more.open ? (
        <Actions>
          <Dbtn small danger testID="connection-remove" label={ui('models.remove')} onPress={onRemove} />
        </Actions>
      ) : null}
    </>
  )
}

function MachineChip({ panel, machine }: { panel: Panel; machine: Machine }): React.JSX.Element {
  const session = useSession()
  const on = !panel.off.includes(machine.id)
  const extra = { id: machine.id, offline: String(!machine.online) }
  if (!supports(machine, panel.kind)) {
    return (
      <View testID="connection-machine" {...data({ ...extra, stale: 'true', on: 'false' })} style={styles.stale}>
        <Txt style={styles.staleText}>{shown(`${machine.name} · ${ui('models.update_agent')}`)}</Txt>
      </View>
    )
  }
  return (
    <View style={[styles.chipSlot, !machine.online && styles.dim]}>
      <RowButton
        testID="connection-machine"
        extra={{ ...extra, stale: 'false' }}
        on={on}
        chip
        onPress={() => {
          void perform(session, { type: 'connection.setMachine', id: panel.id, machineId: machine.id, on: !on })
        }}
      >
        <Box on={on} />
        <Txt numberOfLines={1} style={styles.chipName}>
          {shown(machine.name)}
        </Txt>
      </RowButton>
    </View>
  )
}

function HubRow({ panel, dashboard }: { panel: Panel; dashboard: DashboardState }): React.JSX.Element {
  const session = useSession()
  const confirm = useConfirm()
  const locale = useAppState((state) => state.locale)
  const entries = entriesOf(dashboard).filter((entry) => entry.api.hub === true && entry.account.id === panel.id)
  const healthy = entries.filter((entry) => entry.api.error === undefined)
  const count = healthy.length === 0 ? undefined : Math.max(...healthy.map((entry) => entry.api.models.length))
  return (
    <View testID="connection" {...data({ id: panel.id })} style={styles.row}>
      <Head
        label={panel.label}
        api={panel.kind}
        count={count}
        onRemove={async () => {
          if (!(await confirm(ui('models.remove_confirm', { name: panel.label }), ui('models.remove')))) return
          await perform(session, { type: 'connection.remove', id: panel.id, confirm: true })
        }}
      />
      <View testID="connection-machines" style={styles.machines}>
        {dashboard.machines.map((machine) => (
          <MachineChip key={machine.id} panel={panel} machine={machine} />
        ))}
      </View>
      {panel.checks === undefined || dashboard.guard === undefined ? null : (
        <ConnectionChecks id={panel.id} checks={panel.checks} keyed={dashboard.guard.ready} />
      )}
      {entries.map((entry) =>
        entry.api.error === undefined ? null : (
          <Txt key={entry.machine.id} testID="connection-error" style={styles.error}>
            {shown(ui('models.machine_error', { machine: entry.machine.name, error: connectionError(locale, entry.api.error) }))}
          </Txt>
        ),
      )}
    </View>
  )
}

function OnlyRow({ entry }: { entry: Entry }): React.JSX.Element {
  const session = useSession()
  const confirm = useConfirm()
  const locale = useAppState((state) => state.locale)
  const { machine, provider, account, api } = entry
  return (
    <View testID="connection-only" {...data({ id: account.id, machine: machine.id })} style={styles.row}>
      <Head
        label={account.label}
        api={api.kind}
        count={api.error === undefined ? api.models.length : undefined}
        onRemove={async () => {
          if (!(await confirm(ui('models.remove_confirm', { name: account.label }), ui('models.remove')))) return
          await perform(session, { type: 'account.remove', machineId: machine.id, provider, accountId: account.id, confirm: true })
        }}
      />
      <Txt testID="connection-machine-note" style={styles.note}>
        {shown(ui('models.only_on', { machine: machine.online ? machine.name : `${machine.name} · ${ui('control.offline')}` }))}
      </Txt>
      {api.error === undefined ? null : (
        <Txt testID="connection-error" style={styles.error}>
          {shown(connectionError(locale, api.error))}
        </Txt>
      )}
    </View>
  )
}

export function ApiKeys({ dashboard }: { dashboard: DashboardState }): React.JSX.Element | null {
  const only = machineOnly(dashboard)
  const panels = dashboard.connections
  if (panels === undefined && only.length === 0) return null
  return (
    <Section title={ui('models.section_keys')} testID="api-keys">
      {(panels ?? []).length === 0 && only.length === 0 ? <None>{ui('models.empty')}</None> : null}
      {(panels ?? []).map((panel) => (
        <HubRow key={panel.id} panel={panel} dashboard={dashboard} />
      ))}
      {only.map((entry) => (
        <OnlyRow key={`${entry.machine.id}/${entry.account.id}`} entry={entry} />
      ))}
      {dashboard.guard?.ready === true ? <JevKey /> : null}
    </Section>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'column', gap: 6, paddingTop: 6, paddingBottom: 10, borderTopWidth: 1, borderTopColor: tokens.color.line },
  head: { flexDirection: 'row', alignItems: 'center', columnGap: 8, minWidth: 0 },
  space: { flexGrow: 1 },
  label: { fontWeight: '500', minWidth: 0, flexShrink: 1 },
  machines: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, minWidth: 0 },
  chipSlot: { maxWidth: '100%', minWidth: 0 },
  dim: { opacity: 0.55 },
  chipName: { minWidth: 0, flexShrink: 1 },
  stale: { maxWidth: '100%', borderRadius: 10, paddingVertical: 7, paddingHorizontal: 12, backgroundColor: tokens.color.field, opacity: 0.7 },
  staleText: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  note: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  error: { color: tokens.color.err, fontSize: 13, lineHeight: 17.0625 },
})
