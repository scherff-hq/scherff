import { StyleSheet, View } from 'react-native'
import { alarmSections, creatorText, data as shown, finishedBadge, lastRun, nextRunText, perform, recurrenceText, ui } from '@scherff/client'
import type { RunTone } from '@scherff/client'
import type { AlarmEntry, DashboardState } from '@scherff/client/schemas'
import { useConfirm } from '../list/Ask'
import { useAppState, useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { AlarmSettings } from './AlarmSettings'
import { Dbtn, Foldable, IconBtn, None, Section, listStyles } from './parts'

const TONE_COLOR: Record<RunTone, string | undefined> = {
  ok: tokens.color.live,
  warn: tokens.color.warn,
  error: tokens.color.err,
  neutral: undefined,
}

function Detail({ testID, label, children }: { testID: string; label?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <Txt testID={testID} style={styles.detail}>
      {label === undefined ? null : <Txt style={styles.dim}>{`${label}: `}</Txt>}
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
    <View style={styles.buttons}>
      {alarm.status === 'active' ? <IconBtn icon="pause" testID="alarm-pause" label={ui('alarms.pause')} onPress={act('alarm.pause')} /> : null}
      {alarm.status === 'paused' ? <IconBtn icon="play" testID="alarm-resume" label={ui('alarms.resume')} onPress={act('alarm.resume')} /> : null}
      {live ? <IconBtn danger icon="stop" testID="alarm-cancel" label={ui('alarms.cancel')} onPress={cancel} /> : null}
      {alarm.archivedAt !== undefined ? (
        <IconBtn icon="restore" testID="alarm-restore" label={ui('archive.restore')} onPress={act('alarm.restore')} />
      ) : (
        <IconBtn icon="archive" testID="alarm-archive" label={ui('archive.archive')} onPress={act('alarm.archive')} />
      )}
      <IconBtn danger icon="trash" testID="alarm-remove" label={ui('archive.remove')} onPress={asked} />
    </View>
  )
}

function currentTime(): number {
  return Date.now()
}

function Row({ alarm, zone }: { alarm: AlarmEntry; zone: string }): React.JSX.Element {
  const locale = useAppState((state) => state.locale)
  const now = currentTime()
  const next = nextRunText(locale, alarm, now)
  const last = lastRun(locale, alarm, now)
  const badge = finishedBadge(locale, alarm)
  const once = alarm.schedule.kind === 'once'
  return (
    <View testID="alarm" {...data({ id: alarm.id, status: alarm.status })} style={listStyles.row}>
      <View style={styles.head}>
        <Txt testID="alarm-title" style={listStyles.title}>
          {shown(alarm.title)}
        </Txt>
        <Buttons alarm={alarm} />
      </View>
      {badge === undefined ? null : (
        <View testID="alarm-badge" {...data({ tone: badge.tone })} style={styles.badge}>
          <Txt style={[styles.badgeText, TONE_COLOR[badge.tone] === undefined ? null : { color: TONE_COLOR[badge.tone] }]}>{badge.label}</Txt>
        </View>
      )}
      <View style={styles.details}>
        <Detail testID="alarm-creator">{creatorText(locale, alarm)}</Detail>
        {alarm.machineName === undefined ? null : (
          <Detail testID="alarm-machine">
            {ui('alarms.machine', { name: alarm.machineName })}
            {alarm.machineOnline === false ? <Txt style={styles.warn}>{` (${ui('alarms.offline')})`}</Txt> : null}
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
            <Txt {...data({ tone: last.tone })} style={[styles.value, TONE_COLOR[last.tone] === undefined ? null : { color: TONE_COLOR[last.tone] }]}>
              {last.state}
            </Txt>
          </Detail>
        )}
      </View>
    </View>
  )
}

function Group({ name, alarms, scoped }: { name: 'active' | 'paused' | 'finished'; alarms: AlarmEntry[]; scoped: boolean }): React.JSX.Element | null {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  if (alarms.length === 0) return null
  const title = `${ui(scoped ? `session.alarms_${name}` : `alarms.section_${name}`)} (${String(alarms.length)})`
  const rows = alarms.map((alarm) => <Row key={alarm.id} alarm={alarm} zone={zone} />)
  return (
    <View testID="alarm-section" {...data({ section: name })}>
      {scoped ? (
        <Foldable testID="alarm-fold" kind="section" title={title} defaultOpen={name === 'active'}>
          {rows}
        </Foldable>
      ) : (
        <Section title={title}>{rows}</Section>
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
      {alarms.map((alarm) => (
        <Row key={alarm.id} alarm={alarm} zone={zone} />
      ))}
    </Foldable>
  )
}

export function Alarms({ dashboard, scoped = false }: { dashboard: DashboardState; scoped?: boolean }): React.JSX.Element {
  const session = useSession()
  const sections = alarmSections(dashboard.alarms)
  const spent = sections.finished.some((alarm) => alarm.status === 'done' && alarm.schedule.kind === 'once')
  return (
    <View testID="alarms" style={listStyles.page}>
      {spent && !scoped ? (
        <View style={styles.bulk}>
          <Dbtn small testID="alarms-archive-finished" label={ui('archive.finished')} onPress={() => perform(session, { type: 'alarm.archiveFinished' })} />
        </View>
      ) : null}
      {dashboard.alarms.length === 0 ? (
        <Section>
          <None>{ui(scoped ? 'session.empty_alarms' : 'alarms.empty')}</None>
        </Section>
      ) : null}
      <Group name="active" alarms={sections.active} scoped={scoped} />
      <Group name="paused" alarms={sections.paused} scoped={scoped} />
      <Group name="finished" alarms={sections.finished} scoped={scoped} />
      <ArchivedGroup alarms={sections.archived} scoped={scoped} />
      {scoped || dashboard.alarmSettings === undefined ? null : <AlarmSettings settings={dashboard.alarmSettings} />}
    </View>
  )
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: -6 },
  badge: { alignSelf: 'flex-start', backgroundColor: tokens.color.field, borderRadius: 8, paddingVertical: 1, paddingHorizontal: 7 },
  badgeText: { fontSize: 11, lineHeight: 14.4375, color: tokens.color.dim },
  details: { flexDirection: 'column', gap: 2 },
  detail: { fontSize: 13, lineHeight: 17.0625 },
  dim: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  value: { fontSize: 13, lineHeight: 17.0625 },
  warn: { color: tokens.color.warn, fontSize: 13, lineHeight: 17.0625 },
  bulk: { flexDirection: 'row', paddingHorizontal: 14 },
  buttons: { flexDirection: 'row', gap: 2, flexShrink: 0 },
})
