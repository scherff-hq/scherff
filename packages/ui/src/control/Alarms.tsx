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
import { IconBtn, None, Section } from './parts'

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
  const act = (type: 'alarm.pause' | 'alarm.resume' | 'alarm.cancel' | 'alarm.delete') => () => perform(session, { type, alarmId: alarm.id })
  const asked =
    (type: 'alarm.cancel' | 'alarm.delete', question: 'alarms.cancel_confirm' | 'alarms.delete_confirm', action: 'alarms.cancel' | 'alarms.delete') =>
    async () => {
      if (await confirm(ui(question, { title: alarm.title }), ui(action))) await act(type)()
    }
  if (alarm.status === 'done' || alarm.status === 'cancelled')
    return (
      <View style={styles.buttons}>
        <IconBtn
          danger
          icon="trash"
          testID="alarm-delete"
          label={ui('alarms.delete')}
          onPress={asked('alarm.delete', 'alarms.delete_confirm', 'alarms.delete')}
        />
      </View>
    )
  return (
    <View style={styles.buttons}>
      {alarm.status === 'active' ? (
        <IconBtn icon="pause" testID="alarm-pause" label={ui('alarms.pause')} onPress={act('alarm.pause')} />
      ) : (
        <IconBtn icon="play" testID="alarm-resume" label={ui('alarms.resume')} onPress={act('alarm.resume')} />
      )}
      <IconBtn danger icon="stop" testID="alarm-cancel" label={ui('alarms.cancel')} onPress={asked('alarm.cancel', 'alarms.cancel_confirm', 'alarms.cancel')} />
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
    <View testID="alarm" {...data({ id: alarm.id, status: alarm.status })} style={styles.row}>
      <View style={styles.head}>
        <Txt testID="alarm-title" style={styles.title}>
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

function Group({ name, alarms }: { name: 'active' | 'paused' | 'finished'; alarms: AlarmEntry[] }): React.JSX.Element | null {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  if (alarms.length === 0) return null
  return (
    <View testID="alarm-section" {...data({ section: name })}>
      <Section title={`${ui(`alarms.section_${name}`)} (${String(alarms.length)})`}>
        {alarms.map((alarm) => (
          <Row key={alarm.id} alarm={alarm} zone={zone} />
        ))}
      </Section>
    </View>
  )
}

export function Alarms({ dashboard }: { dashboard: DashboardState }): React.JSX.Element {
  const sections = alarmSections(dashboard.alarms)
  return (
    <View testID="alarms" style={styles.page}>
      {dashboard.alarms.length === 0 ? (
        <Section>
          <None>{ui('alarms.empty')}</None>
        </Section>
      ) : null}
      <Group name="active" alarms={sections.active} />
      <Group name="paused" alarms={sections.paused} />
      <Group name="finished" alarms={sections.finished} />
      {dashboard.alarmSettings === undefined ? null : <AlarmSettings settings={dashboard.alarmSettings} />}
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flexDirection: 'column', gap: 12 },
  row: { flexDirection: 'column', gap: 4, paddingVertical: 9, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: -6 },
  title: { fontWeight: '500', flex: 1, minWidth: 0 },
  badge: { alignSelf: 'flex-start', backgroundColor: tokens.color.field, borderRadius: 8, paddingVertical: 1, paddingHorizontal: 7 },
  badgeText: { fontSize: 11, lineHeight: 14.4375, color: tokens.color.dim },
  details: { flexDirection: 'column', gap: 2 },
  detail: { fontSize: 13, lineHeight: 17.0625 },
  dim: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  value: { fontSize: 13, lineHeight: 17.0625 },
  warn: { color: tokens.color.warn, fontSize: 13, lineHeight: 17.0625 },
  buttons: { flexDirection: 'row', gap: 2, flexShrink: 0 },
})
