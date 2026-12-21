import { StyleSheet, View } from 'react-native'
import { data as shown, notice, perform, ui } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { NOTICE_CODES } from '@scherff/sdk/browser'
import type { Locale, NoticeCode } from '@scherff/sdk/browser'
import { useConfirm } from '../list/Ask'
import { useAppState, useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { useControl } from './context'
import { Chip, Dbtn, None, Remove, Section } from './parts'

type Machine = DashboardState['machines'][number]
type Account = Machine['accounts'][string][number]
type Api = NonNullable<Account['api']>

interface Row {
  machine: Machine
  provider: string
  account: Account
  api: Api
}

function rowsOf(dashboard: DashboardState): Row[] {
  return dashboard.machines.flatMap((machine) =>
    Object.entries(machine.accounts).flatMap(([provider, accounts]) =>
      accounts.flatMap((account) => (account.api === undefined ? [] : [{ machine, provider, account, api: account.api }])),
    ),
  )
}

export function connectionCount(dashboard: DashboardState): number {
  return rowsOf(dashboard).length
}

export function modelsAvailable(dashboard: DashboardState): boolean {
  return dashboard.machines.some((machine) => machine.connections === true) || connectionCount(dashboard) > 0
}

export function connectionError(locale: Locale, code: string): string {
  return (NOTICE_CODES as readonly string[]).includes(code) ? notice(locale, code as NoticeCode) : ui('models.error_unknown')
}

function kindLabel(kind: string): string {
  return kind === 'anthropic' ? ui('models.kind_anthropic') : kind
}

function ConnectionRow({ row }: { row: Row }): React.JSX.Element {
  const session = useSession()
  const confirm = useConfirm()
  const locale = useAppState((state) => state.locale)
  const { machine, provider, account, api } = row
  return (
    <View testID="connection" {...data({ id: account.id, machine: machine.id })} style={styles.row}>
      <View style={styles.head}>
        <Txt testID="connection-label" numberOfLines={1} style={styles.label}>
          {shown(account.label)}
        </Txt>
        <Chip testID="connection-kind">{shown(kindLabel(api.kind))}</Chip>
        {api.error === undefined ? <Chip testID="connection-count">{ui('models.count', { count: api.models.length })}</Chip> : null}
        <Remove
          testID="connection-remove"
          label={ui('models.remove')}
          onPress={async () => {
            if (!(await confirm(ui('models.remove_confirm', { name: account.label }), ui('models.remove')))) return
            await perform(session, { type: 'account.remove', machineId: machine.id, provider, accountId: account.id, confirm: true })
          }}
        />
      </View>
      <Txt testID="connection-machine" style={styles.note}>
        {shown(machine.online ? machine.name : `${machine.name} · ${ui('control.offline')}`)}
      </Txt>
      {api.error === undefined ? null : (
        <Txt testID="connection-error" style={styles.error}>
          {shown(connectionError(locale, api.error))}
        </Txt>
      )}
    </View>
  )
}

export function ModelsScreen({ dashboard }: { dashboard: DashboardState }): React.JSX.Element {
  const { flows } = useControl()
  const rows = rowsOf(dashboard)
  return (
    <Section testID="models">
      {rows.length === 0 ? <None>{ui('models.empty')}</None> : null}
      {rows.map((row) => (
        <ConnectionRow key={`${row.machine.id}/${row.account.id}`} row={row} />
      ))}
      <View style={styles.actions}>
        <Dbtn small testID="models-add" label={ui('models.add')} onPress={flows.addConnection} />
      </View>
    </Section>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'column', gap: 4, paddingTop: 8, paddingBottom: 6 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 },
  label: { fontWeight: '500', minWidth: 0, flexShrink: 1 },
  note: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  error: { color: tokens.color.err, fontSize: 13, lineHeight: 17.0625 },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 10 },
})
