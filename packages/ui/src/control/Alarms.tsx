import type { ReactNode } from 'react'
import { View } from 'react-native'
import { alarmSections, creatorText, data as shown, finishedBadge, lastRun, nextRunText, perform, recurrenceText, ui } from '@scherff/client'
import type { AlarmEntry, DashboardState } from '@scherff/client/schemas'
import { useConfirm } from '../list/Ask'
import { useAppState, useSession } from '../session'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { AlarmSettings } from './AlarmSettings'
import { ItemRow, TONE_COLOR, itemText } from './ItemRow'
import { Dbtn, Foldable, None, Section, listStyles } from './parts'

function Detail({ testID, label, children }: { testID: string; label?: string; children: ReactNode }): React.JSX.Element {
  return (
    <Txt testID={testID} style={itemText.sub}>
      {label === undefined ? null : `${label}: `}
      {children}
    </Txt>
  )
}

function Buttons({ alarm }: { alarm: AlarmEntry }): React.JSX.Element {
  const session = useSession()
  const confirm = useConfirm()
  const act = (type: 'alarm.pause' | 'alarm.resume' | 'alarm.cancel' | 'alarm.archive' | 'alarm.restore') => () => perform(session, { type, alarmId: alarm.id })
  const asked = async () => {
    if (await confirm(ui('archive.remove_alarm_confirm', { title: alarm.title }), ui('archive.remove'))) {
      await perform(session, { type: 'alarm.remove', alarmId: alarm.id })
    }
  }
  const cancel = async () => {
    if (await confirm(ui('alarms.cancel_confirm', { title: alarm.title }), ui('alarms.cancel'))) await act('alarm.cancel')()
  }
  const live = alarm.status === 'active' || alarm.status === 'paused'
  return (
    <>
      {alarm.status === 'active' ? <Dbtn small testID="alarm-pause" label={ui('alarms.pause')} onPress={act('alarm.pause')} /> : null}
      {alarm.status === 'paused' ? <Dbtn small testID="alarm-resume" label={ui('alarms.resume')} onPress={act('alarm.resume')} /> : null}
      {alarm.archivedAt !== undefined ? (
        <Dbtn small testID="alarm-restore" label={ui('archive.restore')} onPress={act('alarm.restore')} />
      ) : (
        <Dbtn small testID="alarm-archive" label={ui('archive.archive')} onPress={act('alarm.archive')} />
      )}
      {live ? <Dbtn small danger testID="alarm-cancel" label={ui('alarms.cancel')} onPress={cancel} /> : null}
      <Dbtn small danger testID="alarm-remove" label={ui('archive.remove')} onPress={asked} />
    </>
  )
}

function currentTime(): number {
  return Date.now()
}

type LastRun = NonNullable<ReturnType<typeof lastRun>>

function LastState({ last }: { last: LastRun }): React.JSX.Element {
  const color = TONE_COLOR[last.tone]
  return (
    <Txt {...data({ tone: last.tone })} style={[itemText.sub, color === undefined ? null : { color }]}>
      {last.state}
    </Txt>
  )
}

function Facts({ alarm, zone, last }: { alarm: AlarmEntry; zone: string; last: LastRun | undefined }): React.JSX.Element {
  const locale = useAppState((state) => state.locale)
  const next = nextRunText(locale, alarm, currentTime())
  const once = alarm.schedule.kind === 'once'
  return (
    <>
      <Detail testID="alarm-creator">{creatorText(locale, alarm)}</Detail>
      {alarm.machineName === undefined ? null : (
        <Detail testID="alarm-machine">
          {ui('alarms.machine', { name: alarm.machineName })}
          {alarm.machineOnline === false ? <Txt style={itemText.warn}>{` (${ui('alarms.offline')})`}</Txt> : null}
        </Detail>
      )}
      <Detail testID={once ? 'alarm-when' : 'alarm-frequency'} label={ui(once ? 'alarms.when' : 'alarms.frequency')}>
        {shown(recurrenceText(locale, alarm.schedule, zone))}
      </Detail>
      {next === '' || once ? null : (
        <Detail testID="alarm-next" label={ui('alarms.next')}>
          {next}
        </Detail>
      )}
      {last === undefined ? null : (
        <Detail testID="alarm-last" label={ui('alarms.last')}>
          {`${last.time} · `}
          <LastState last={last} />
        </Detail>
      )}
    </>
  )
}

function Value({ alarm }: { alarm: AlarmEntry }): React.JSX.Element | null {
  const locale = useAppState((state) => state.locale)
  const badge = finishedBadge(locale, alarm)
  if (badge !== undefined) {
    const color = TONE_COLOR[badge.tone]
    return (
      <Txt testID="alarm-badge" {...data({ tone: badge.tone })} style={[itemText.sub, color === undefined ? null : { color }]}>
        {badge.label}
      </Txt>
    )
  }
  const next = alarm.status === 'active' ? nextRunText(locale, alarm, currentTime()) : ''
  if (next === '') return null
  return (
    <Txt testID="alarm-due" style={itemText.value}>
      {next}
    </Txt>
  )
}

function Row({ alarm, zone, first }: { alarm: AlarmEntry; zone: string; first: boolean }): React.JSX.Element {
  const locale = useAppState((state) => state.locale)
  const last = lastRun(locale, alarm, currentTime())
  const live = alarm.status === 'active' || alarm.status === 'paused'
  const trouble = live && (last?.tone === 'warn' || last?.tone === 'error') ? last : undefined
  const rhythm = alarm.schedule.kind === 'once' ? ui('alarms.once') : recurrenceText(locale, alarm.schedule, zone)
  return (
    <ItemRow
      testID="alarm"
      extra={{ id: alarm.id, status: alarm.status }}
      first={first}
      titleID="alarm-title"
      title={alarm.title}
      value={<Value alarm={alarm} />}
      facts={<Facts alarm={alarm} zone={zone} last={last} />}
      actions={<Buttons alarm={alarm} />}
    >
      <Txt testID="alarm-sub" style={itemText.sub}>
        {shown([rhythm, alarm.machineName].filter((part) => part !== undefined).join(' · '))}
        {alarm.machineOnline === false ? <Txt style={itemText.warn}>{` (${ui('alarms.offline')})`}</Txt> : null}
      </Txt>
      {trouble === undefined ? null : (
        <Detail testID="alarm-trouble" label={ui('alarms.last')}>
          <LastState last={trouble} />
        </Detail>
      )}
    </ItemRow>
  )
}

interface GroupProps {
  name: 'active' | 'paused' | 'finished'
  alarms: AlarmEntry[]
  scoped: boolean
  action?: ReactNode
}

function Group({ name, alarms, scoped, action }: GroupProps): React.JSX.Element | null {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  if (alarms.length === 0) return null
  const title = `${ui(scoped ? `session.alarms_${name}` : `alarms.section_${name}`)} (${String(alarms.length)})`
  const rows = alarms.map((alarm, at) => <Row key={alarm.id} alarm={alarm} zone={zone} first={at === 0} />)
  return (
    <View testID="alarm-section" {...data({ section: name })}>
      {scoped ? (
        <Foldable testID="alarm-fold" kind="section" title={title} defaultOpen={name === 'active'}>
          {rows}
        </Foldable>
      ) : (
        <Section title={title} action={action}>
          {rows}
        </Section>
      )}
    </View>
  )
}

function ArchivedGroup({ alarms, scoped }: { alarms: AlarmEntry[]; scoped: boolean }): React.JSX.Element | null {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  if (alarms.length === 0) return null
  return (
    <Foldable
      testID="alarm-archive-section"
      kind="archive"
      title={`${ui(scoped ? 'session.alarms_archive' : 'archive.section')} (${String(alarms.length)})`}
      defaultOpen={false}
    >
      {alarms.map((alarm, at) => (
        <Row key={alarm.id} alarm={alarm} zone={zone} first={at === 0} />
      ))}
    </Foldable>
  )
}

export function Alarms({ dashboard, scoped = false }: { dashboard: DashboardState; scoped?: boolean }): React.JSX.Element {
  const session = useSession()
  const sections = alarmSections(dashboard.alarms)
  const spent = sections.finished.some((alarm) => alarm.status === 'done' && alarm.schedule.kind === 'once')
  const archive =
    spent && !scoped ? (
      <Dbtn small testID="alarms-archive-finished" label={ui('archive.finished')} onPress={() => perform(session, { type: 'alarm.archiveFinished' })} />
    ) : undefined
  return (
    <View testID="alarms" style={listStyles.page}>
      {dashboard.alarms.length === 0 ? (
        <Section>
          <None>{ui(scoped ? 'session.empty_alarms' : 'alarms.empty')}</None>
        </Section>
      ) : null}
      <Group name="active" alarms={sections.active} scoped={scoped} />
      <Group name="paused" alarms={sections.paused} scoped={scoped} />
      <Group name="finished" alarms={sections.finished} scoped={scoped} action={archive} />
      <ArchivedGroup alarms={sections.archived} scoped={scoped} />
      {scoped || dashboard.alarmSettings === undefined ? null : <AlarmSettings settings={dashboard.alarmSettings} />}
    </View>
  )
}
