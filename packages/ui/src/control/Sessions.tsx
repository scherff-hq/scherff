import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { data as shown, labelText, notice, perform, select, statusLabel, ui } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { formatContext, formatCost } from '@scherff/sdk/browser'
import type { Action } from '@scherff/sdk/browser'
import { fade, hoveredOf } from '../list/touch'
import { useAppState, useSession } from '../session'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { NoMachines } from './AddMachineHint'
import { Dbtn, None } from './parts'

type Entry = DashboardState['sessions'][number]

const FIRST_SCREEN = 8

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

function SessionRow({
  entry,
  confirming,
  setConfirming,
  leave,
}: {
  entry: Entry
  confirming: boolean
  setConfirming: (on: boolean) => void
  leave: () => void
}): React.JSX.Element {
  const { state } = useSession()
  const locale = useAppState((value) => value.locale)
  const status = entry.offline === true ? ui('list.machine_off', { machine: entry.machineName }) : statusLabel(entry.status)
  const sub = [status, entry.offline === true ? undefined : entry.machineName, entry.account].filter((part) => part !== undefined && part !== '').join(' · ')
  const context = entry.context === undefined ? undefined : formatContext(entry.context.used, entry.context.limit, locale)
  return (
    <Pressable
      testID="session"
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
        <Txt testID="session-title" style={styles.title}>
          {shown(entry.title)}
        </Txt>
        <Txt testID="session-sub" style={styles.sub}>
          {shown(sub)}
        </Txt>
        {context === undefined ? null : (
          <Txt testID="session-context" style={styles.sub}>
            {shown(context)}
          </Txt>
        )}
        {entry.cost === undefined ? null : (
          <Txt testID="session-cost" style={styles.sub}>
            {shown(formatCost({ tokens: entry.cost.tokens, ...(entry.cost.usd === undefined ? {} : { usd: entry.cost.usd }) }, locale))}
          </Txt>
        )}
        <Buttons entry={entry} confirming={confirming} setConfirming={setConfirming} />
      </View>
    </Pressable>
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
      {sessions.slice(0, shownCount).map((entry) => (
        <SessionRow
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
  row: { flexDirection: 'row', gap: 10, paddingVertical: 9, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 10 },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 6, flexShrink: 0 },
  mid: { flex: 1, minWidth: 0 },
  title: { fontWeight: '500' },
  sub: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  confirm: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, flexShrink: 1, minWidth: 0 },
  confirmText: { flexBasis: '100%', flexGrow: 1, fontSize: 13, lineHeight: 17.0625, color: tokens.color.dim },
})
