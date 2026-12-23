import { memo, useCallback, useEffect, useSyncExternalStore } from 'react'
import { StyleSheet, View } from 'react-native'
import { openBeside, openPanes, select, subscribe } from '@scherff/client'
import type { RowParts, State, Sub } from '@scherff/client'
import { ui } from '@scherff/client'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { Avatar } from './Avatar'
import { Grip } from './Drag'
import { markStyle } from './dragTypes'
import { Badge, Pinmark } from './parts'
import { ROW_MIN, fade } from './touch'
import type { Point } from './press'
import { prefetch } from '../chat/Reader'
import { TickMark } from '../chat/TickMark'
import { useAppState, useSession } from '../session'
import { markOpening } from './useVersion'

const WARM_DELAY_MS = 400
const TICKS = { idle: tokens.color.dim, read: tokens.color.accent }
const SELECTED_TICKS = { idle: tokens.color.metaOut, read: tokens.color.readOut }

export interface RowProps {
  id: string
  parts: RowParts
  sig: string
  rail: boolean
  lines: number
  narrow: boolean
  onMenu: (id: string, at: Point) => void
}

function SubLine({ sub, selected, lines }: { sub: Sub; selected: boolean; lines: number }): React.JSX.Element {
  const color = selected ? tokens.color.metaOut : tokens.color.dim
  return (
    <Txt testID="sub" numberOfLines={lines} style={{ color, fontSize: 16, lineHeight: 21 }}>
      {sub.draft === undefined ? (
        <>
          {sub.own ? <Txt testID="own">{`${ui('list.you')} `}</Txt> : null}
          {sub.text}
        </>
      ) : (
        <>
          <Txt testID="draft" style={{ color: selected ? tokens.color.onSel : tokens.color.err, fontSize: 16, lineHeight: 21 }}>
            {ui('list.draft')}
          </Txt>
          {` ${sub.draft}`}
        </>
      )}
    </Txt>
  )
}

function Stamp({ parts }: { parts: RowParts }): React.JSX.Element {
  return (
    <View style={styles.stamp}>
      {parts.tick === undefined ? null : <TickMark short state={parts.tick} colors={parts.selected ? SELECTED_TICKS : TICKS} />}
      <Txt testID="time" style={{ color: parts.selected ? tokens.color.onSel : tokens.color.dim, fontSize: 12, lineHeight: 15.75 }}>
        {parts.time}
      </Txt>
    </View>
  )
}

function trailingOf(parts: RowParts, rail: boolean): React.JSX.Element | null {
  if (parts.unread > 0) return <Badge count={parts.unread} mute={parts.muted} small={false} selected={parts.selected} rail={rail} />
  if (parts.pinned && !rail) return <Pinmark color={parts.selected ? tokens.color.onSel : tokens.color.dim} />
  return null
}

function openConversation(state: State, id: string, beside: boolean): void {
  markOpening(state)
  if (beside) openBeside(state, id)
  else select(state, id)
}

function useSelectedParts(id: string, given: RowParts): RowParts {
  const { state } = useSession()
  const selected = useSyncExternalStore(
    (listener) => subscribe(state, listener),
    () => state.current === id,
  )
  return selected === given.selected ? given : { ...given, selected }
}

function useWarm(id: string): () => void {
  const session = useSession()
  useEffect(() => {
    const timer = setTimeout(() => {
      prefetch(session, id)
    }, WARM_DELAY_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [session, id])
  return useCallback(() => {
    prefetch(session, id)
  }, [session, id])
}

function RowView({ id, parts: given, rail, lines, narrow, onMenu }: RowProps): React.JSX.Element {
  const session = useSession()
  const warm = useWarm(id)
  const parts = useSelectedParts(id, given)
  const inPane = useAppState((state) => !narrow && state.panes !== undefined && openPanes(state).includes(id))
  const trailing = trailingOf(parts, rail)
  return (
    <Grip
      item={{ kind: 'conversation', id }}
      testID={`row-${id}`}
      title={parts.title}
      onWarm={warm}
      onTap={(beside) => {
        openConversation(session.state, id, beside && !narrow)
      }}
      onMenu={(at) => {
        onMenu(id, at)
      }}
    >
      {({ hover, mark }) => (
        <View
          style={[
            styles.row,
            rail && styles.rail,
            narrow && styles.narrow,
            hover && styles.hover,
            inPane && styles.inPane,
            parts.selected && styles.selected,
            markStyle(mark),
            fade('background-color', motion.transitions.rowHover[0]?.duration ?? 0, 'ease'),
          ]}
        >
          <Avatar
            avatar={parts.avatar}
            initials={parts.initials}
            size={48}
            closed={parts.closed}
            dot={parts.live}
            dotBorder={parts.selected ? tokens.color.sel : tokens.color.panel}
          />
          {rail ? null : (
            <View style={styles.mid}>
              <Txt testID="name" numberOfLines={lines} style={[styles.name, parts.closed && { color: tokens.color.dim }]}>
                {parts.title}
              </Txt>
              <SubLine sub={parts.sub} selected={parts.selected} lines={lines} />
            </View>
          )}
          <View style={[styles.rt, rail && styles.railRt]}>
            {rail ? null : <Stamp parts={parts} />}
            {trailing}
          </View>
        </View>
      )}
    </Grip>
  )
}

export const ConversationRow = memo(
  RowView,
  (a, b) => a.sig === b.sig && a.rail === b.rail && a.lines === b.lines && a.narrow === b.narrow && a.onMenu === b.onMenu,
)

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 8, padding: 8, borderRadius: 16, minHeight: ROW_MIN, position: 'relative' },
  rail: { justifyContent: 'center', marginTop: 0, marginBottom: 2, marginHorizontal: 6, paddingHorizontal: 0, paddingVertical: 6 },
  narrow: { paddingVertical: 9 },
  hover: { backgroundColor: tokens.color.hover },
  inPane: { backgroundColor: tokens.color.accentBg },
  selected: { backgroundColor: tokens.color.sel },
  mid: { flex: 1, minWidth: 0 },
  name: { fontWeight: '500', lineHeight: 21 },
  stamp: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  rt: { flexDirection: 'column', alignItems: 'flex-end', justifyContent: 'center', gap: 4, flexShrink: 0, minWidth: 44, minHeight: 40 },
  railRt: { position: 'absolute', top: 0, right: 0, minWidth: 0, minHeight: 0 },
})
