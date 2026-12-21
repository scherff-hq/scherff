import { StyleSheet, View } from 'react-native'
import { data as shown, perform, setLogin, ui } from '@scherff/client'
import type { QuotaWatch } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { compact, useLayout } from '../layout'
import { useConfirm } from '../list/Ask'
import { useAppState, useSession } from '../session'
import type { Session } from '../session'
import { useNow } from '../shell/useNow'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { Chip, Dbtn, None, Remove } from './parts'
import { UsageBars } from './Usage'

type Machine = DashboardState['machines'][number]
type Account = Machine['accounts'][string][number]
type Which = { add: true } | { accountId: string } | undefined

const NARROW_MAX = 760
const MIN_ROW_WIDTH = 320

function providerLabel(machine: Machine, provider: string): string {
  return machine.providers.find((entry) => entry.id === provider)?.label ?? provider
}

function hasLogin(machine: Machine, provider: string): boolean {
  return machine.providers.some((entry) => entry.id === provider && entry.capabilities.login)
}

function quotaPending(machine: Machine, provider: string, account: Account): boolean {
  const declared = machine.providers.find((entry) => entry.id === provider)
  return machine.online && declared?.capabilities.usage === true && account.usage === undefined && account.loggedOut !== true
}

async function startProviderLogin(session: Session, machine: Machine, provider: string, which?: Which): Promise<void> {
  const ok = await perform(session, { type: 'provider.login', machineId: machine.id, provider, ...which })
  if (ok) setLogin(session.state, { machineId: machine.id, provider, label: providerLabel(machine, provider), kind: 'provider', ...which })
}

function AccountUsage({ machine, provider, account, quota }: { machine: Machine; provider: string; account: Account; quota: QuotaWatch }): React.JSX.Element {
  const locale = useAppState((state) => state.locale)
  const now = useNow()
  if (!quotaPending(machine, provider, account)) return <UsageBars usage={account.usage} locale={locale} now={now} />
  if (account.usageMissing !== true && quota.status(`${machine.id}/${provider}/${account.id}`) === 'waiting')
    return <UsageBars usage={account.usage} locale={locale} now={now} waiting />
  return (
    <Txt testID="quota-missing" style={styles.missing}>
      {ui('control.usage_missing')}
    </Txt>
  )
}

function AccountRow({
  machine,
  provider,
  account,
  named,
  quota,
}: {
  machine: Machine
  provider: string
  account: Account
  named: boolean
  quota: QuotaWatch
}): React.JSX.Element {
  const session = useSession()
  const confirm = useConfirm()
  const narrow = compact(useLayout(), NARROW_MAX)
  return (
    <View testID="account" {...data({ id: account.id })} style={[styles.account, narrow && styles.accountNarrow]}>
      <View style={styles.head}>
        <Txt testID="account-label" numberOfLines={1} style={styles.label}>
          {shown(account.label)}
        </Txt>
        {named ? <Chip testID="account-provider">{providerLabel(machine, provider)}</Chip> : null}
        {account.isDefault ? <Chip>{ui('control.default')}</Chip> : null}
        {account.loggedIn === true ? <Chip>{ui('control.logged_in')}</Chip> : null}
        {account.loggedOut === true ? <Chip>{ui('control.logged_out')}</Chip> : null}
        {account.usage?.plan === undefined ? null : <Chip>{shown(account.usage.plan)}</Chip>}
        {account.loggedOut === true && hasLogin(machine, provider) ? (
          <Dbtn
            small
            testID="account-login"
            label={ui('control.login_account')}
            onPress={() => startProviderLogin(session, machine, provider, account.isDefault ? undefined : { accountId: account.id })}
          />
        ) : null}
        {account.removable ? (
          <Remove
            testID="account-remove"
            label={ui('control.remove_account')}
            onPress={async () => {
              if (!(await confirm(ui('control.remove_confirm', { account: account.label }), ui('control.remove_account')))) return
              await perform(session, { type: 'account.remove', machineId: machine.id, provider, accountId: account.id, confirm: true })
            }}
          />
        ) : null}
      </View>
      <AccountUsage machine={machine} provider={provider} account={account} quota={quota} />
    </View>
  )
}

function AddAccount({ machine, provider }: { machine: Machine; provider: string }): React.JSX.Element {
  const session = useSession()
  const label = providerLabel(machine, provider)
  return (
    <Dbtn
      small
      style={styles.shrink}
      testID="machine-login"
      kind={provider}
      label={ui('control.add_account', { provider: label })}
      onPress={async () => {
        if (hasLogin(machine, provider)) {
          await startProviderLogin(session, machine, provider, { add: true })
          return
        }
        const ok = await perform(session, { type: 'account.loginStart', machineId: machine.id, provider })
        if (ok) setLogin(session.state, { machineId: machine.id, provider, label, kind: 'account' })
      }}
    />
  )
}

function MachineButtons({ machine }: { machine: Machine }): React.JSX.Element | null {
  const session = useSession()
  if (!machine.online) return null
  const entries = Object.entries(machine.accounts)
  return (
    <>
      {entries.map(([provider]) =>
        machine.providers.some((entry) => entry.id === provider && entry.capabilities.accounts) &&
        !machine.installable?.some((entry) => entry.id === provider) ? (
          <AddAccount key={`add-${provider}`} machine={machine} provider={provider} />
        ) : null,
      )}
      {machine.providers
        .filter((entry) => entry.capabilities.login && (machine.accounts[entry.id]?.length ?? 0) === 0)
        .map((entry) => (
          <Dbtn
            key={`login-${entry.id}`}
            small
            style={styles.shrink}
            testID="machine-provider-login"
            kind={entry.id}
            label={ui('control.provider_login', { provider: entry.label })}
            onPress={() => startProviderLogin(session, machine, entry.id)}
          />
        ))}
      {(machine.installable ?? []).map((entry) => (
        <Dbtn
          key={`install-${entry.id}`}
          small
          style={styles.shrink}
          testID="machine-install"
          kind={entry.id}
          pending={machine.installing?.includes(entry.id) === true}
          label={ui('control.install_provider', { provider: entry.label })}
          onPress={() => perform(session, { type: 'provider.install', machineId: machine.id, provider: entry.id })}
        />
      ))}
    </>
  )
}

function MachineBlock({ machine, first, quota }: { machine: Machine; first: boolean; quota: QuotaWatch }): React.JSX.Element {
  const cramped = useLayout().width < MIN_ROW_WIDTH
  const entries = Object.entries(machine.accounts)
  const named = entries.filter(([, accounts]) => accounts.some((account) => account.api === undefined)).length > 1
  return (
    <>
      <View testID="machine" {...data({ id: machine.id })} style={[styles.machine, cramped && styles.machineWrap, !first && styles.machineNext]}>
        <View style={[styles.dot, machine.online && { backgroundColor: tokens.color.live }]} />
        <Txt testID="machine-name" style={styles.name}>
          {shown(machine.name)}
        </Txt>
        <Txt testID="machine-state" style={styles.state}>
          {ui(machine.online ? 'control.online' : 'control.offline')}
        </Txt>
        <MachineButtons machine={machine} />
      </View>
      {entries.flatMap(([provider, accounts]) =>
        accounts
          .filter((account) => account.api === undefined)
          .map((account) => (
            <AccountRow key={`${provider}/${account.id}`} machine={machine} provider={provider} account={account} named={named} quota={quota} />
          )),
      )}
    </>
  )
}

export function MachineList({ dashboard, quota }: { dashboard: DashboardState; quota: QuotaWatch }): React.JSX.Element {
  if (dashboard.machines.length === 0) return <None>{ui('control.no_machines')}</None>
  return (
    <View style={styles.list}>
      {dashboard.machines.map((machine, at) => (
        <MachineBlock key={machine.id} machine={machine} first={at === 0} quota={quota} />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  list: { flexDirection: 'column' },
  machine: { flexDirection: 'row', alignItems: 'center', columnGap: 8, paddingTop: 6, paddingBottom: 4 },
  machineWrap: { flexWrap: 'wrap', rowGap: 4 },
  machineNext: { marginTop: 8, borderTopWidth: 1, borderTopColor: tokens.color.line, paddingTop: 12 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: tokens.color.swOff, flexShrink: 0 },
  name: { fontWeight: '600' },
  state: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, flexGrow: 1, flexShrink: 0 },
  shrink: { flexShrink: 1, minWidth: 0 },
  account: { flexDirection: 'column', gap: 6, paddingTop: 8, paddingBottom: 6, paddingLeft: 16 },
  accountNarrow: { paddingLeft: 4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 },
  label: { fontWeight: '500', minWidth: 0, flexShrink: 1 },
  missing: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
})
