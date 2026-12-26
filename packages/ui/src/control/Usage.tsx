import { StyleSheet, View } from 'react-native'
import { data as shown, ui } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { formatReset, resetTime } from '@scherff/sdk/browser'
import type { Locale } from '@scherff/sdk/browser'
import { compact, useLayout } from '../layout'
import { Sk } from '../shell/Skeleton'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'

export type Usage = NonNullable<DashboardState['machines'][number]['accounts'][string][number]['usage']>
type Window = NonNullable<Usage['fiveHour']>

const FULL = 100
const HIGH = 80
const MISSING = '–'
const NARROW_MAX = 760
const WIDE = 216

function channels(hex: string): [number, number, number] {
  return [Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16), Number.parseInt(hex.slice(5, 7), 16)]
}

export function fillColor(percent: number): string {
  const from = channels(tokens.color.err)
  const to = channels(tokens.color.accent)
  const ratio = percent / FULL
  const mixed = from.map((part, at) => Math.round(part * ratio + (to[at] ?? 0) * (1 - ratio)))
  return `rgb(${mixed.join(', ')})`
}

function Meter({
  name,
  track,
  percent,
  reset,
  ...rest
}: {
  name: string
  track: React.ReactNode
  percent: React.ReactNode
  reset: React.ReactNode
  accessibilityLabel?: string
}): React.JSX.Element {
  const narrow = compact(useLayout(), NARROW_MAX)
  return (
    <View testID="usage-bar" {...rest} style={[styles.meter, narrow ? styles.meterNarrow : styles.meterWide]}>
      <Txt numberOfLines={1} style={styles.name}>
        {name}
      </Txt>
      <View style={styles.track}>{track}</View>
      <View style={styles.percentCell}>{percent}</View>
      <View style={narrow ? undefined : styles.resetCell}>{reset}</View>
    </View>
  )
}

function WaitingBar({ kind, name }: { kind: string; name: string }): React.JSX.Element {
  return (
    <Meter
      {...data({ kind, percent: '', pending: 'true' })}
      name={name}
      track={<Sk style={styles.fillSkeleton} />}
      percent={<Sk style={styles.numSkeleton} />}
      reset={<Sk style={styles.resetSkeleton} />}
    />
  )
}

function Bar({
  kind,
  name,
  window,
  locale,
  now,
  label,
}: {
  kind: string
  name: string
  window: Window | undefined
  locale: Locale
  now: number
  label?: string | undefined
}) {
  const percent = window === undefined ? undefined : Math.max(0, Math.min(FULL, Math.round(window.utilization)))
  const text = percent === undefined ? MISSING : percent >= FULL ? ui('control.usage_used') : ui('control.percent', { n: percent })
  const full = [name, text, formatReset(window?.resetsAt, { locale, now })].filter((part) => part !== '').join(' ')
  return (
    <Meter
      {...data({ kind, ...(label === undefined ? {} : { label }), percent: percent === undefined ? '' : String(percent) })}
      accessibilityLabel={full}
      name={name}
      track={
        percent === undefined ? null : (
          <View testID="usage-fill" style={{ width: `${String(percent)}%`, height: '100%', borderRadius: 3, backgroundColor: fillColor(percent) }} />
        )
      }
      percent={
        <Txt testID="usage-percent" numberOfLines={1} style={[styles.percent, percent !== undefined && percent >= HIGH && styles.high]}>
          {text}
        </Txt>
      }
      reset={
        <Txt testID="usage-reset" numberOfLines={1} style={styles.reset}>
          {shown(resetTime(window?.resetsAt, { locale, now }))}
        </Txt>
      }
    />
  )
}

export function UsageBars({
  usage,
  locale,
  now,
  waiting = false,
}: {
  usage: Usage | undefined
  locale: Locale
  now: number
  waiting?: boolean
}): React.JSX.Element {
  if (waiting)
    return (
      <View style={styles.meters}>
        <WaitingBar kind="session" name={ui('control.usage_session')} />
        <WaitingBar kind="weekly" name={ui('control.usage_weekly')} />
      </View>
    )
  const limits = usage?.limits ?? []
  return (
    <View style={styles.meters}>
      {usage?.fiveHour !== undefined || limits.length === 0 ? (
        <Bar kind="session" name={ui('control.usage_session')} window={usage?.fiveHour} locale={locale} now={now} />
      ) : null}
      {usage?.sevenDay !== undefined || limits.length === 0 ? (
        <Bar kind="weekly" name={ui('control.usage_weekly')} window={usage?.sevenDay} locale={locale} now={now} />
      ) : null}
      {limits.map((limit, at) => (
        <Bar
          key={`${limit.window}-${limit.label ?? ''}-${String(at)}`}
          kind={limit.window}
          name={shown(limit.label ?? limit.window)}
          window={limit}
          locale={locale}
          now={now}
          label={limit.label}
        />
      ))}
    </View>
  )
}

const small = { fontSize: 13, lineHeight: 17.0625 }

const styles = StyleSheet.create({
  meters: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4, flexShrink: 1, minWidth: 0 },
  meter: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  meterWide: { width: WIDE },
  meterNarrow: { flexGrow: 1, flexShrink: 1, flexBasis: '44%' },
  name: { color: tokens.color.dim, ...small, flexShrink: 0, maxWidth: 96 },
  track: { flex: 1, minWidth: 20, height: 6, borderRadius: 3, backgroundColor: tokens.color.field, overflow: 'hidden' },
  percentCell: { minWidth: 34, alignItems: 'flex-end' },
  percent: { ...small, textAlign: 'right', fontVariant: ['tabular-nums'] },
  high: { color: tokens.color.err },
  resetCell: { width: 62 },
  reset: { color: tokens.color.dim, fontSize: 12, lineHeight: 15.75 },
  fillSkeleton: { height: '100%', borderRadius: 3 },
  numSkeleton: { width: 28, height: 13 },
  resetSkeleton: { width: 34, height: 12 },
})
