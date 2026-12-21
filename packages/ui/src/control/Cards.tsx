import { Pressable, StyleSheet, View } from 'react-native'
import { notificationCount, notificationsOn, summarize, ui } from '@scherff/client'
import type { IconName } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { compact, useLayout } from '../layout'
import { fade, hoveredOf } from '../list/touch'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { modelsAvailable, connectionCount } from './Models'
import { LOCALES, MIRRORS, MODES } from './Settings'
import { useAppState } from '../session'
import type { View as Screen } from './views'

const NARROW_MAX = 760
const WIDE_COLUMNS = 3
const NARROW_COLUMNS = 2
const GAP = 12
const FULL = 100

export interface CardsProps {
  dashboard: DashboardState
  devices: number | undefined
  devicesFailed: boolean
  hidden: number
  open: (view: Exclude<Screen, 'cards' | 'feed'>) => void
}

interface CardData {
  view: Exclude<Screen, 'cards' | 'feed'>
  icon: IconName
  title: string
  summary: string
  badge?: { text: string; warn: boolean }
}

function Card({ card, open, basis }: { card: CardData; open: CardsProps['open']; basis: string }): React.JSX.Element {
  return (
    <Pressable
      testID="santral-card"
      role="button"
      accessibilityLabel={card.title}
      {...data({ view: card.view })}
      onPress={() => {
        open(card.view)
      }}
      style={(state) => [
        styles.card,
        { flexBasis: basis as never },
        hoveredOf(state) && { backgroundColor: tokens.color.hover2 },
        state.pressed && { transform: [{ scale: motion.pressScale }] },
        fade('background-color', motion.fast, 'ease'),
      ]}
    >
      <View style={styles.top}>
        <View style={styles.icon}>
          <Icon color={tokens.color.accentL} name={card.icon} size={18} width={1.8} />
        </View>
        {card.badge === undefined ? null : (
          <View testID="santral-card-badge" style={[styles.badge, card.badge.warn ? styles.badgeWarn : styles.badgeLive]}>
            <Txt style={[styles.badgeText, { color: card.badge.warn ? tokens.color.warn : tokens.color.live }]}>{card.badge.text}</Txt>
          </View>
        )}
      </View>
      <Txt testID="santral-card-title" style={styles.title}>
        {card.title}
      </Txt>
      <Txt testID="santral-card-summary" style={styles.summary}>
        {card.summary}
      </Txt>
    </Pressable>
  )
}

function accountCount(dashboard: DashboardState): number {
  return dashboard.machines.reduce(
    (sum, machine) => sum + Object.values(machine.accounts).reduce((inner, list) => inner + list.filter((account) => account.api === undefined).length, 0),
    0,
  )
}

function devicesCard(props: CardsProps): CardData {
  const { devices, devicesFailed } = props
  const base = { view: 'devices', icon: 'device', title: ui('devices.heading') } as const
  if (devices === undefined) return { ...base, summary: devicesFailed ? ui('devices.load_failed') : '' }
  if (devices === 0) return { ...base, summary: ui('devices.empty') }
  return { ...base, summary: ui('control.devices_count', { count: devices }), badge: { text: String(devices), warn: false } }
}

function quotaCard(dashboard: DashboardState): CardData {
  const worst = summarize(dashboard)
  const percent = Math.max(0, Math.min(FULL, Math.round(worst.max)))
  return {
    view: 'quota',
    icon: 'pie',
    title: ui('control.quota_heading'),
    summary: dashboard.machines.length === 0 ? ui('control.no_machines') : ui('control.quota_summary', { percent, accounts: accountCount(dashboard) }),
    badge: { text: ui('control.percent', { n: percent }), warn: worst.level !== 'ok' },
  }
}

function sessionsCard(dashboard: DashboardState): CardData {
  const live = dashboard.sessions.filter((session) => session.offline !== true)
  const busy = live.filter((session) => session.status === 'busy').length
  return {
    view: 'sessions',
    icon: 'rows',
    title: ui('control.sessions'),
    summary: live.length === 0 ? ui('control.no_sessions') : ui('control.sessions_summary', { count: live.length, busy }),
  }
}

function alarmsCard(dashboard: DashboardState): CardData {
  const active = dashboard.alarms.filter((alarm) => alarm.status === 'active').length
  return { view: 'alarms', icon: 'clock', title: ui('control.alarms'), summary: ui('control.alarms_summary', { active }) }
}

function jobsCard(dashboard: DashboardState): CardData {
  const running = dashboard.jobs.filter((job) => job.state === 'running').length
  return { view: 'jobs', icon: 'term', title: ui('control.jobs'), summary: ui('control.jobs_summary', { running }) }
}

function notificationsCard(on: boolean, count: number): CardData {
  const base = { view: 'notifications', icon: 'bell', title: ui('notify.title'), summary: ui(on ? 'notify.on' : 'notify.off') } as const
  return count === 0 ? base : { ...base, badge: { text: String(count), warn: false } }
}

function memoryCard(dashboard: DashboardState): CardData | undefined {
  const panel = dashboard.memory
  if (panel === undefined) return undefined
  const summary = panel.saved === null ? 'memory.summary_unset' : (`memory.summary_${panel.saved.source.kind}` as const)
  return { view: 'memory', icon: 'folder', title: ui('memory.title'), summary: ui(summary) }
}

function toolkitCard(dashboard: DashboardState): CardData | undefined {
  const panel = dashboard.toolkit
  if (panel === undefined) return undefined
  const count = panel.entries.length
  return {
    view: 'toolkit',
    icon: 'plus',
    title: ui('toolkit.title'),
    summary: count === 0 ? ui('toolkit.summary_none') : ui('toolkit.summary_count', { count }),
  }
}

function modelsCard(dashboard: DashboardState): CardData | undefined {
  if (!modelsAvailable(dashboard)) return undefined
  const count = connectionCount(dashboard)
  return {
    view: 'models',
    icon: 'grid',
    title: ui('models.title'),
    summary: count === 0 ? ui('models.summary_none') : ui('models.summary_count', { count }),
  }
}

export function Cards(props: CardsProps): React.JSX.Element {
  const { dashboard, hidden, open } = props
  const narrow = compact(useLayout(), NARROW_MAX)
  const locale = useAppState((state) => state.locale)
  const notifying = useAppState((state) => notificationsOn(state))
  const pending = useAppState((state) => notificationCount(state))
  const columns = narrow ? NARROW_COLUMNS : WIDE_COLUMNS
  const basis = `${String(Math.floor(FULL / columns) - 4)}%`
  const cards: CardData[] = [
    devicesCard(props),
    quotaCard(dashboard),
    sessionsCard(dashboard),
    alarmsCard(dashboard),
    jobsCard(dashboard),
    notificationsCard(notifying, pending),
    {
      view: 'settings',
      icon: 'sliders',
      title: ui('control.settings'),
      summary: [ui(MODES[dashboard.mode].label), ui(MIRRORS[dashboard.mirror].label), LOCALES[locale]].join(' · '),
    },
  ]
  const memory = memoryCard(dashboard)
  if (memory !== undefined) cards.splice(cards.length - 1, 0, memory)
  const toolkit = toolkitCard(dashboard)
  if (toolkit !== undefined) cards.splice(cards.length - 1, 0, toolkit)
  const models = modelsCard(dashboard)
  if (models !== undefined) cards.splice(cards.length - 1, 0, models)
  if (hidden > 0) cards.push({ view: 'hidden', icon: 'hide', title: ui('control.hidden_groups'), summary: ui('control.hidden_summary', { count: hidden }) })
  const spacers = (columns - (cards.length % columns)) % columns
  return (
    <View testID="santral-cards" style={styles.grid}>
      {cards.map((card) => (
        <Card key={card.view} card={card} open={open} basis={basis} />
      ))}
      {Array.from({ length: spacers }, (_, at) => (
        <View key={`spacer-${String(at)}`} aria-hidden style={[styles.spacer, { flexBasis: basis as never }]} />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  card: {
    flexGrow: 1,
    flexShrink: 0,
    minWidth: 0,
    minHeight: 104,
    backgroundColor: tokens.color.field,
    borderRadius: 14,
    padding: 14,
    gap: 6,
  },
  spacer: { flexGrow: 1, flexShrink: 0, minWidth: 0, height: 0 },
  top: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 6 },
  icon: { width: 34, height: 34, borderRadius: 10, backgroundColor: tokens.color.accentBg, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  badge: { borderRadius: 9, paddingVertical: 2, paddingHorizontal: 8, flexShrink: 1 },
  badgeLive: { backgroundColor: tokens.color.liveBg },
  badgeWarn: { backgroundColor: tokens.color.warnBg },
  badgeText: { fontSize: 12, lineHeight: 15.75 },
  title: { fontWeight: '500', fontSize: 16, lineHeight: 21 },
  summary: { fontSize: 13, lineHeight: 17.0625, color: tokens.color.dim },
})
