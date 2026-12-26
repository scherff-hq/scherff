import { Pressable, StyleSheet, View } from 'react-native'
import { data as shown, perform, setLogin, ui } from '@scherff/client'
import type { QuotaWatch } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { compact, useLayout } from '../layout'
import { useConfirm } from '../list/Ask'
import { useCollapsed } from '../list/collapsedStore'
import { growing, slopFor } from '../list/touch'
import { useAppState, useSession } from '../session'
import type { Session } from '../session'
import { useNow } from '../shell/useNow'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { Dbtn, instant, None } from './parts'
import { Actions, More, Tag, useMore } from './rows'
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

function AccountLogin({ machine, provider, account }: RowProps): React.JSX.Element | null {
  const session = useSession()
  if (account.loggedOut !== true) return null
  if (!hasLogin(machine, provider)) return <Tag testID="account-state">{ui('control.logged_out')}</Tag>
  return (
    <Dbtn
      small
      testID="account-login"
      label={ui('control.login_account')}
      onPress={() => startProviderLogin(session, machine, provider, account.isDefault ? undefined : { accountId: account.id })}
    />
  )
}

interface RowProps {
  machine: Machine
  provider: string
  account: Account
}

function AccountRow({ machine, provider, account, quota }: RowProps & { quota: QuotaWatch }): React.JSX.Element {
  const session = useSession()
  const confirm = useConfirm()
  const narrow = compact(useLayout(), NARROW_MAX)
  const more = useMore()
  const usage =
    account.loggedOut === true && account.usage === undefined ? null : <AccountUsage machine={machine} provider={provider} account={account} quota={quota} />
  return (
    <View testID="account" {...data({ id: account.id })} style={styles.account}>
      <View style={styles.head}>
        <Txt testID="account-label" numberOfLines={1} style={styles.label}>
          {shown(account.label)}
        </Txt>
        {account.isDefault ? <Tag testID="account-default">{ui('control.default')}</Tag> : null}
        {account.usage?.plan === undefined ? null : <Tag testID="account-plan">{shown(account.usage.plan)}</Tag>}
        <View style={styles.space} />
        {narrow ? null : usage}
        <AccountLogin machine={machine} provider={provider} account={account} />
        {account.removable ? <More name={account.label} open={more.open} onPress={more.toggle} /> : <View style={styles.noMore} />}
      </View>
      {narrow ? usage : null}
      {more.open ? (
        <Actions>
          <Dbtn
            small
            danger
            testID="account-remove"
            label={ui('control.remove_account')}
            onPress={async () => {
              if (!(await confirm(ui('control.remove_confirm', { account: account.label }), ui('control.remove_account')))) return
              await perform(session, { type: 'account.remove', machineId: machine.id, provider, accountId: account.id, confirm: true })
            }}
          />
        </Actions>
      ) : null}
    </View>
  )
}

export function addableProviders(machine: Machine): { id: string; label: string }[] {
  if (!machine.online) return []
  return Object.keys(machine.accounts)
    .filter(
      (provider) =>
        machine.providers.some((entry) => entry.id === provider && entry.capabilities.accounts) && !machine.installable?.some((entry) => entry.id === provider),
    )
    .map((provider) => ({ id: provider, label: providerLabel(machine, provider) }))
}

export function installableProviders(machine: Machine): { id: string; label: string }[] {
  return machine.online ? (machine.installable ?? []) : []
}

export async function startAddAccount(session: Session, machine: Machine, provider: string): Promise<void> {
  if (hasLogin(machine, provider)) {
    await startProviderLogin(session, machine, provider, { add: true })
    return
  }
  const ok = await perform(session, { type: 'account.loginStart', machineId: machine.id, provider })
  if (ok) setLogin(session.state, { machineId: machine.id, provider, label: providerLabel(machine, provider), kind: 'account' })
}

function MachineButtons({ machine }: { machine: Machine }): React.JSX.Element | null {
  const session = useSession()
  if (!machine.online) return null
  return (
    <>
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

function MachineHead({ machine, open, onToggle }: { machine: Machine; open: boolean; onToggle: (() => void) | undefined }): React.JSX.Element {
  const title = (
    <>
      <View style={[styles.dot, machine.online && { backgroundColor: tokens.color.live }]} />
      <Txt testID="machine-name" style={styles.name}>
        {shown(machine.name)}
      </Txt>
      <Txt testID="machine-state" style={styles.state}>
        {ui(machine.online ? 'control.online' : 'control.offline')}
      </Txt>
    </>
  )
  if (onToggle === undefined) return <View style={styles.title}>{title}</View>
  const label = `${machine.name} · ${ui(open ? 'section.collapse' : 'section.expand')}`
  return (
    <Pressable
      testID="machine-toggle"
      role="button"
      aria-label={label}
      aria-expanded={open}
      accessibilityLabel={label}
      accessibilityState={{ expanded: open }}
      {...instant}
      onPress={onToggle}
      hitSlop={slopFor(30)}
      style={styles.title}
    >
      {title}
      <View style={open ? styles.turned : undefined}>
        <Icon color={tokens.color.dim} name="chev" size={16} width={1.7} />
      </View>
    </Pressable>
  )
}

function MachineBlock({
  machine,
  first,
  quota,
  closed,
  onToggle,
}: {
  machine: Machine
  first: boolean
  quota: QuotaWatch
  closed: boolean
  onToggle: () => void
}): React.JSX.Element {
  const cramped = useLayout().width < MIN_ROW_WIDTH
  const groups = Object.entries(machine.accounts)
    .map(([provider, accounts]) => ({ provider, accounts: accounts.filter((account) => account.api === undefined) }))
    .filter((group) => group.accounts.length > 0)
  return (
    <>
      <View testID="machine" {...data({ id: machine.id })} style={[styles.machine, cramped && styles.machineWrap, !first && styles.machineNext]}>
        <MachineHead machine={machine} open={!closed} onToggle={groups.length === 0 ? undefined : onToggle} />
        <MachineButtons machine={machine} />
      </View>
      {closed
        ? null
        : groups.map(({ provider, accounts }) => (
            <View key={provider}>
              {groups.length < 2 ? null : (
                <Txt testID="account-provider" style={styles.provider}>
                  {shown(providerLabel(machine, provider))}
                </Txt>
              )}
              {accounts.map((account) => (
                <AccountRow key={account.id} machine={machine} provider={provider} account={account} quota={quota} />
              ))}
            </View>
          ))}
    </>
  )
}

export function MachineList({ dashboard, quota }: { dashboard: DashboardState; quota: QuotaWatch }): React.JSX.Element {
  const collapsed = useCollapsed()
  if (dashboard.machines.length === 0) return <None>{ui('control.no_machines')}</None>
  return (
    <View style={styles.list}>
      {dashboard.machines.map((machine, at) => (
        <MachineBlock
          key={machine.id}
          machine={machine}
          first={at === 0}
          quota={quota}
          closed={collapsed.has('quota', machine.id)}
          onToggle={() => {
            collapsed.toggle('quota', machine.id)
          }}
        />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  list: { flexDirection: 'column' },
  machine: { flexDirection: 'row', alignItems: 'center', columnGap: 8, paddingTop: 6, paddingBottom: 4 },
  machineWrap: { flexWrap: 'wrap', rowGap: 4 },
  machineNext: { marginTop: 8, borderTopWidth: 1, borderTopColor: tokens.color.line, paddingTop: 12 },
  title: { flexDirection: 'row', alignItems: 'center', columnGap: 8, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  turned: { transform: [{ rotate: '180deg' }] },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: tokens.color.swOff, flexShrink: 0 },
  name: { fontWeight: '600', flexShrink: 1, minWidth: 0 },
  state: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, flexGrow: 1, flexShrink: 0 },
  shrink: { flexShrink: 1, minWidth: 0 },
  provider: { color: tokens.color.accentL, fontSize: 13, lineHeight: 17.0625, fontWeight: '600', marginTop: 10, marginBottom: 2 },
  account: { gap: 2, paddingVertical: 5, borderTopWidth: 1, borderTopColor: tokens.color.line },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0, ...growing(34) },
  label: { minWidth: 0, flexShrink: 1 },
  space: { flexGrow: 1 },
  noMore: { width: 30 },
  missing: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
})
