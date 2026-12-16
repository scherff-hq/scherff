import { StyleSheet, View } from 'react-native'
import { data as shown, ui } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { formatReset } from '@scherff/sdk/browser'
import type { Locale } from '@scherff/sdk/browser'
import { compact, useLayout } from '../layout'
import { Sk } from '../shell/Skeleton'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'

export type Usage = NonNullable<DashboardState['machines'][number]['accounts'][string][number]['usage']>
type Window = NonNullable<Usage['fiveHour']>

const FULL = 100
const MISSING = '–'
const WIDE_NAME = 112
const NARROW_NAME = 96
const WIDE_PERCENT = 44
const NARROW_PERCENT = 40
const GAP = 10
const NARROW_MAX = 760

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

function useColumns(): { name: number; percent: number; reset: number } {
  const narrow = compact(useLayout(), NARROW_MAX)
  const name = narrow ? NARROW_NAME : WIDE_NAME
  return { name, percent: narrow ? NARROW_PERCENT : WIDE_PERCENT, reset: name + GAP }
}

function Cells({
  name,
  track,
  percent,
  reset,
  columns,
}: {
  name: string
  track: React.ReactNode
  percent: React.ReactNode
  reset: React.ReactNode
  columns: ReturnType<typeof useColumns>
}) {
  return (
    <>
      <View style={styles.line}>
        <Txt style={[styles.name, { width: columns.name }]}>{name}</Txt>
        <View style={styles.track}>{track}</View>
        <View style={{ width: columns.percent, alignItems: 'flex-end' }}>{percent}</View>
      </View>
      <View style={{ marginLeft: columns.reset, marginTop: 1 }}>{reset}</View>
    </>
  )
}

function WaitingBar({ kind, name }: { kind: string; name: string }): React.JSX.Element {
  const columns = useColumns()
  return (
    <View testID="usage-bar" {...data({ kind, percent: '', pending: 'true' })} style={styles.bar}>
      <Cells
        columns={columns}
        name={name}
        track={<Sk style={styles.fillSkeleton} />}
        percent={<Sk style={styles.numSkeleton} />}
        reset={<Sk style={styles.resetSkeleton} />}
      />
    </View>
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
  const columns = useColumns()
  const percent = window === undefined ? undefined : Math.max(0, Math.min(FULL, Math.round(window.utilization)))
  const reset = window === undefined ? '' : formatReset(window.resetsAt, { locale, now })
  const text = percent === undefined ? MISSING : percent >= FULL ? ui('control.usage_used') : ui('control.percent', { n: percent })
  return (
    <View
      testID="usage-bar"
      {...data({ kind, ...(label === undefined ? {} : { label }), percent: percent === undefined ? '' : String(percent) })}
      style={styles.bar}
    >
      <Cells
        columns={columns}
        name={name}
        track={
          percent === undefined ? null : (
            <View testID="usage-fill" style={{ width: `${String(percent)}%`, height: '100%', borderRadius: 4, backgroundColor: fillColor(percent) }} />
          )
        }
        percent={
          <Txt testID="usage-percent" style={styles.percent}>
            {text}
          </Txt>
        }
        reset={
          <Txt testID="usage-reset" style={styles.reset}>
            {reset}
          </Txt>
        }
      />
    </View>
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
      <>
        <WaitingBar kind="session" name={ui('control.usage_session')} />
        <WaitingBar kind="weekly" name={ui('control.usage_weekly')} />
      </>
    )
  const limits = usage?.limits ?? []
  return (
    <>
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
    </>
  )
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'column' },
  line: { flexDirection: 'row', alignItems: 'center', columnGap: GAP },
  name: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, flexShrink: 0 },
  track: { flex: 1, height: 8, borderRadius: 4, backgroundColor: tokens.color.field, overflow: 'hidden' },
  percent: { fontSize: 13, lineHeight: 17.0625, textAlign: 'right', fontVariant: ['tabular-nums'] },
  reset: { color: tokens.color.dim, fontSize: 12, lineHeight: 15.75 },
  fillSkeleton: { height: '100%', borderRadius: 4 },
  numSkeleton: { width: 30, height: 13 },
  resetSkeleton: { width: 90, height: 12 },
})
