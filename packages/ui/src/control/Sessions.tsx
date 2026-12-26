import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { data as shown, labelText, notice, perform, select, statusLabel, ui } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { contextLine, formatCost } from '@scherff/sdk/browser'
import type { Action } from '@scherff/sdk/browser'
import { compact, useLayout } from '../layout'
import { fade, hoveredOf } from '../list/touch'
import { useAppState, useSession } from '../session'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { NoMachines } from './AddMachineHint'
import { Dbtn, None } from './parts'
import { More, useMore } from './rows'
import { fillColor } from './Usage'

type Entry = DashboardState['sessions'][number]

const FIRST_SCREEN = 8
const NARROW_MAX = 760
const FULL = 100
const HIGH = 80

const STATUS_COLOR: Record<string, string> = {
  idle: tokens.color.live,
  busy: tokens.color.accentL,
  awaiting_answer: tokens.color.err,
  awaiting_permission: tokens.color.err,
}

function CloseAsk({ entry, action, onCancel, onDone }: { entry: Entry; action: Action; onCancel: () => void; onDone: () => void }): React.JSX.Element {
  const session = useSession()
  const locale = useAppState((state) => state.locale)
  return (
    <View testID="close-confirm" style={styles.confirm}>
      <Txt testID="close-confirm-text" style={styles.confirmText}>
        {notice(locale, entry.status === 'idle' ? 'close_confirm' : 'close_confirm_busy')}
      </Txt>
      <Dbtn
        small
        danger
        testID="close-confirm-yes"
        label={notice(locale, 'button_close')}
        onPress={async () => {
          if (await perform(session, action.type === 'session.close' ? { ...action, confirm: true } : action)) onDone()
        }}
      />
      <Dbtn small testID="close-confirm-cancel" label={ui('new.cancel')} onPress={onCancel} />
    </View>
  )
}

function Buttons({ entry, confirming, setConfirming }: { entry: Entry; confirming: boolean; setConfirming: (on: boolean) => void }): React.JSX.Element | null {
  const session = useSession()
  const { state } = session
  const closer = entry.actions.find((item) => item.action.type === 'session.close')
  const items = [
    ...(entry.capabilities.compact
      ? [{ key: 'compact', action: { type: 'session.compact', conversationId: entry.conversationId } as Action, label: ui('head.compact') }]
      : []),
    ...entry.actions.map((item, at) => ({ key: `action-${String(at)}`, action: item.action, label: labelText(state, item.label) })),
  ]
  if (items.length === 0) return null
  if (confirming && closer !== undefined)
    return (
      <View style={styles.buttons}>
        <CloseAsk
          entry={entry}
          action={closer.action}
          onCancel={() => {
            setConfirming(false)
          }}
          onDone={() => {
            setConfirming(false)
          }}
        />
      </View>
    )
  return (
    <View testID="session-buttons" style={styles.buttons}>
      {items.map((item) => {
        const closing = item.action.type === 'session.close'
        return (
          <Dbtn
            key={item.key}
            small
            danger={closing}
            testID={closing ? 'session-close' : 'session-action'}
            label={item.label}
            onPress={() => {
              if (item.action.type === 'session.close' && !item.action.confirm) {
                setConfirming(true)
                return undefined
              }
              return perform(session, item.action)
            }}
          />
        )
      })}
    </View>
  )
}

function ContextBar({ used, limit }: { used: number; limit: number }): React.JSX.Element {
  const narrow = compact(useLayout(), NARROW_MAX)
  const n = Math.max(0, Math.min(FULL, Math.round((used / limit) * FULL)))
  return (
    <View testID="session-context" {...data({ percent: String(n) })} style={styles.context}>
      <View style={[styles.track, narrow && styles.trackNarrow]}>
        <View style={{ width: `${String(n)}%`, height: '100%', borderRadius: 3, backgroundColor: fillColor(n) }} />
      </View>
      <Txt style={[styles.percent, n >= HIGH && styles.high]}>{ui('control.percent', { n })}</Txt>
    </View>
  )
}

function Facts({ entry }: { entry: Entry }): React.JSX.Element | null {
  const locale = useAppState((value) => value.locale)
  const { context, cost } = entry
  if (context === undefined && cost === undefined) return null
  return (
    <View style={styles.facts}>
      {context === undefined ? null : (
        <Txt testID="session-context-line" style={styles.sub}>
          {shown(contextLine(context.used, context.limit, locale))}
        </Txt>
      )}
      {cost === undefined ? null : (
        <Txt testID="session-cost" style={styles.sub}>
          {shown(formatCost({ tokens: cost.tokens, ...(cost.usd === undefined ? {} : { usd: cost.usd }) }, locale))}
        </Txt>
      )}
    </View>
  )
}

interface SessionRowProps {
  first: boolean
  entry: Entry
  confirming: boolean
  setConfirming: (on: boolean) => void
  leave: () => void
}

function SessionRow({ first, entry, confirming, setConfirming, leave }: SessionRowProps): React.JSX.Element {
  const { state } = useSession()
  const narrow = compact(useLayout(), NARROW_MAX)
  const more = useMore()
  const off = entry.offline === true
  const status = off ? ui('list.machine_off', { machine: entry.machineName }) : statusLabel(entry.status)
  const place = [off ? undefined : entry.machineName, entry.account].filter((part) => part !== undefined && part !== '').join(' · ')
  const where = (
    <Txt testID="session-sub" numberOfLines={1} style={[styles.sub, !narrow && styles.where]}>
      {shown(place)}
    </Txt>
  )
  return (
    <View testID="session-row" style={[styles.item, first && styles.first]}>
      <View style={styles.line}>
        <Pressable
          testID="session"
          role="button"
          {...data({ id: entry.conversationId })}
          onPress={() => {
            select(state, entry.conversationId)
            leave()
          }}
          style={(press) => [styles.row, hoveredOf(press) && { backgroundColor: tokens.color.hover }, fade('background-color', motion.fast, 'ease')]}
        >
          <View
            testID="session-dot"
            {...data({ status: entry.status })}
            accessibilityLabel={status}
            style={[styles.dot, { backgroundColor: STATUS_COLOR[entry.status] ?? tokens.color.swOff }]}
          />
          <View style={styles.mid}>
            <View style={styles.names}>
              <Txt testID="session-title" numberOfLines={1} style={styles.title}>
                {shown(entry.title)}
              </Txt>
              {entry.status === 'idle' && !off ? null : (
                <Txt testID="session-status" numberOfLines={1} style={[styles.sub, styles.status]}>
                  {shown(status)}
                </Txt>
              )}
            </View>
            {narrow ? where : null}
          </View>
          {narrow ? null : where}
          {entry.context === undefined ? null : <ContextBar used={entry.context.used} limit={entry.context.limit} />}
        </Pressable>
        <More name={entry.title} open={more.open} onPress={more.toggle} />
      </View>
      {more.open || confirming ? (
        <View style={styles.extra}>
          <Facts entry={entry} />
          <Buttons entry={entry} confirming={confirming} setConfirming={setConfirming} />
        </View>
      ) : null}
    </View>
  )
}

function useFirstScreen(total: number): number {
  const [rest, setRest] = useState(total <= FIRST_SCREEN)
  useEffect(() => {
    if (rest) return undefined
    const handle = setTimeout(() => {
      setRest(true)
    }, 0)
    return () => {
      clearTimeout(handle)
    }
  }, [rest])
  return rest ? total : FIRST_SCREEN
}

export function SessionList({ sessions, noMachines, leave }: { sessions: Entry[]; noMachines: boolean; leave: () => void }): React.JSX.Element {
  const shownCount = useFirstScreen(sessions.length)
  const [confirming, setConfirming] = useState<ReadonlySet<string>>(new Set())
  const [tracked, setTracked] = useState(sessions)
  if (tracked !== sessions) {
    setTracked(sessions)
    setConfirming((all) => {
      const kept = new Set([...all].filter((id) => sessions.some((entry) => entry.conversationId === id)))
      return kept.size === all.size ? all : kept
    })
  }
  if (sessions.length === 0) return noMachines ? <NoMachines /> : <None>{ui('control.no_sessions')}</None>
  return (
    <View style={styles.list}>
      {sessions.slice(0, shownCount).map((entry, at) => (
        <SessionRow
          first={at === 0}
          key={entry.conversationId}
          entry={entry}
          confirming={confirming.has(entry.conversationId)}
          setConfirming={(on) => {
            setConfirming((all) => {
              const next = new Set(all)
              if (on) next.add(entry.conversationId)
              else next.delete(entry.conversationId)
              return next
            })
          }}
          leave={leave}
        />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  list: { flexDirection: 'column' },
  first: { borderTopWidth: 0 },
  item: { borderTopWidth: 1, borderTopColor: tokens.color.line },
  line: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  row: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingVertical: 5,
    paddingHorizontal: 8,
    marginLeft: -8,
    borderRadius: 10,
  },
  dot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  mid: { flex: 1, minWidth: 0 },
  names: { flexDirection: 'row', alignItems: 'baseline', gap: 8, minWidth: 0 },
  title: { fontWeight: '500', flexShrink: 1, minWidth: 0 },
  status: { flexShrink: 0 },
  sub: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  where: { flexShrink: 1, minWidth: 0 },
  context: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  track: { width: 60, height: 6, borderRadius: 3, backgroundColor: tokens.color.field, overflow: 'hidden' },
  trackNarrow: { width: 36 },
  percent: { width: 36, textAlign: 'right', color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, fontVariant: ['tabular-nums'] },
  high: { color: tokens.color.err },
  extra: { paddingLeft: 18, paddingBottom: 10, gap: 6 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  confirm: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, flexShrink: 1, minWidth: 0 },
  confirmText: { flexBasis: '100%', flexGrow: 1, fontSize: 13, lineHeight: 17.0625, color: tokens.color.dim },
})
