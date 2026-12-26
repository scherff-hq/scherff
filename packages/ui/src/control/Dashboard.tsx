import { useEffect, useMemo, useReducer } from 'react'
import { StyleSheet, View } from 'react-native'
import { createQuotaWatch, data as shown, labelText, perform, ui } from '@scherff/client'
import type { QuotaWatch } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { compact, useLayout } from '../layout'
import { DashboardSkeleton } from '../shell/Skeleton'
import { useAppState, useSession } from '../session'
import { Animate } from '../ui/Animate'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { tokens } from '../theme/tokens'
import { MachineList } from './Accounts'
import { ApiKeys } from './Connections'
import { OwnAgents } from './OwnAgents'
import { AddMachineButton } from './AddMachineHint'
import { Alarms } from './Alarms'
import { Jobs } from './Jobs'
import { useControl } from './context'
import { Cards } from './Cards'
import { DevicesSection, useDevicesModel } from './Devices'
import { Feed } from './Feed'
import { MemoryScreen } from './Memory'
import { ToolkitScreen } from './Toolkit'
import { NotificationsSection } from './Notifications'
import type { View as Screen } from './views'
import { Bar, Dbtn, Section } from './parts'
import { SessionList } from './Sessions'
import { Settings } from './Settings'

const NARROW_MAX = 760

function ActionBar({ dashboard }: { dashboard: DashboardState }): React.JSX.Element {
  const session = useSession()
  const { flows } = useControl()
  return (
    <View testID="actions">
      <Bar>
        <Dbtn testID="ctl-new" label={ui('control.new_session')} onPress={flows.newSession} style={styles.primary} />
        <Dbtn testID="ctl-resume" label={ui('control.resume')} onPress={flows.resume} />
        <Dbtn testID="ctl-repo" label={ui('control.repo_add')} onPress={flows.addRepo} />
        <Dbtn testID="ctl-machine" label={ui('machine.add')} onPress={flows.addMachine} />
        {dashboard.plugins.map((entry) => (
          <Dbtn
            key={`${entry.plugin}/${entry.id}`}
            testID="plugin-button"
            extra={{ plugin: entry.plugin, id: entry.id }}
            label={labelText(session.state, entry.label)}
            onPress={() => perform(session, entry.action)}
          />
        ))}
      </Bar>
    </View>
  )
}

function HiddenGroups(): React.JSX.Element | null {
  const { api } = useSession()
  const folders = useAppState((state) => state.folders)
  const hidden = folders.filter((folder) => folder.hidden === true)
  if (hidden.length === 0) return null
  return (
    <Section title={ui('control.hidden_groups')} testID="hidden-groups">
      {hidden.map((folder) => (
        <View key={folder.id} testID="hidden-group" {...data({ id: folder.id })} style={styles.hidden}>
          <View style={styles.mid}>
            <Txt style={styles.title}>{shown(folder.name)}</Txt>
          </View>
          <Dbtn small testID="hidden-show" label={ui('control.show')} onPress={() => api.updateFolder({ id: folder.id, hidden: false })} />
        </View>
      ))}
    </Section>
  )
}

function QuotaView({ dashboard, quota }: { dashboard: DashboardState; quota: QuotaWatch }): React.JSX.Element {
  const { flows } = useControl()
  return (
    <View testID="quota" style={styles.quota}>
      <View style={styles.top}>
        <Dbtn testID="accounts-add" label={ui('models.add_account')} onPress={flows.addAccount} />
      </View>
      <Section title={ui('models.section_subscriptions')} testID="subscriptions">
        <MachineList dashboard={dashboard} quota={quota} />
      </Section>
      <ApiKeys dashboard={dashboard} />
      <OwnAgents dashboard={dashboard} />
      <AddMachineButton />
    </View>
  )
}

function Detail({
  view,
  dashboard,
  quota,
  leave,
  devices,
}: {
  view: Exclude<Screen, 'cards' | 'feed'>
  dashboard: DashboardState
  quota: QuotaWatch
  leave: () => void
  devices: ReturnType<typeof useDevicesModel>
}): React.JSX.Element {
  switch (view) {
    case 'devices':
      return <DevicesSection model={devices.model} view={devices.view} />
    case 'quota':
      return <QuotaView dashboard={dashboard} quota={quota} />
    case 'sessions':
      return (
        <Section testID="sessions">
          <SessionList sessions={dashboard.sessions} noMachines={dashboard.machines.length === 0} leave={leave} />
        </Section>
      )
    case 'alarms':
      return <Alarms dashboard={dashboard} />
    case 'jobs':
      return <Jobs dashboard={dashboard} />
    case 'notifications':
      return (
        <Section testID="notifications">
          <NotificationsSection />
        </Section>
      )
    case 'memory':
      return dashboard.memory === undefined ? <></> : <MemoryScreen dashboard={dashboard} />
    case 'toolkit':
      return dashboard.toolkit === undefined ? <></> : <ToolkitScreen dashboard={dashboard} />
    case 'settings':
      return (
        <Section testID="settings">
          <Settings dashboard={dashboard} />
        </Section>
      )
    case 'hidden':
      return <HiddenGroups />
  }
}

export function Dashboard({ leave, view, setView }: { leave: () => void; view: Screen; setView: (view: Screen) => void }): React.JSX.Element {
  const session = useSession()
  const narrow = compact(useLayout(), NARROW_MAX)
  const dashboard = useAppState((state) => state.dashboard)
  const folders = useAppState((state) => state.folders)
  const devices = useDevicesModel()
  const hidden = folders.filter((folder) => folder.hidden === true).length
  useEffect(() => {
    if (
      (view === 'hidden' && hidden === 0) ||
      (view === 'memory' && dashboard !== undefined && dashboard.memory === undefined) ||
      (view === 'toolkit' && dashboard !== undefined && dashboard.toolkit === undefined)
    )
      setView('cards')
  })
  useAppState((state) => state.locale)
  const [, repaint] = useReducer((count: number) => count + 1, 0)
  const quota = useMemo(
    () => createQuotaWatch({ schedule: session.schedule, waitMs: () => session.state.quotaWaitMs, expired: repaint }),
    [session.schedule, session.state],
  )
  useEffect(() => {
    quota.finish()
  })
  useEffect(() => quota.dispose, [quota])
  return (
    <Animate name="controlRise" testID="control" style={[frameStyles.control, narrow && frameStyles.narrow]}>
      {dashboard === undefined ? <DashboardSkeleton /> : null}
      {dashboard !== undefined && view === 'cards' ? <ActionBar dashboard={dashboard} /> : null}
      <Feed
        mode={dashboard === undefined || view === 'cards' ? 'strip' : view === 'feed' ? 'list' : 'hidden'}
        onOpen={() => {
          setView('feed')
        }}
        onEmpty={() => {
          setView('cards')
        }}
      />
      {dashboard !== undefined && view === 'cards' ? (
        <Cards dashboard={dashboard} devices={devices.view.devices?.length} devicesFailed={devices.view.failed} hidden={hidden} open={setView} />
      ) : null}
      {dashboard !== undefined && view !== 'cards' && view !== 'feed' ? (
        <Detail view={view} dashboard={dashboard} quota={quota} leave={leave} devices={devices} />
      ) : null}
    </Animate>
  )
}

export const frameStyles = StyleSheet.create({
  control: { flexDirection: 'column', gap: 12, width: '100%', maxWidth: 960, alignSelf: 'center', marginBottom: 8, paddingTop: 4, paddingHorizontal: 12 },
  narrow: { paddingHorizontal: 8 },
})

const styles = StyleSheet.create({
  primary: { backgroundColor: tokens.color.accent },
  quota: { flexDirection: 'column', gap: 12 },
  top: { flexDirection: 'row', justifyContent: 'flex-end' },
  hidden: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 10 },
  mid: { flex: 1, minWidth: 0 },
  title: { fontWeight: '500', color: tokens.color.text },
})
