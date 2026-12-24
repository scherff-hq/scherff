import { useRef } from 'react'
import type { ComponentRef } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { choicesOf, isServerChat, linksChip, serverChatOf, sessionLinks, ui } from '@scherff/client'
import type { SessionChoice } from '@scherff/client'
import { serverChatItems } from '../chat/serverMenu'
import { useConfirm } from '../list/Ask'
import { useMenu } from '../list/Menu'
import type { MenuItem } from '../list/menuTypes'
import type { Point } from '../list/press'
import { useStateVersion } from '../list/useVersion'
import { useAppState, useSession } from '../session'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { useControl } from './context'
import { controlFade, instant } from './parts'
import { useSubagents } from './SessionSheet'
import { growing } from '../list/touch'

const MENU_GAP = 4
const MORE_OWNER = 'head-more'

function More({ itemsAt }: { itemsAt: (at: Point) => MenuItem[] }): React.JSX.Element {
  const menu = useMenu()
  const ref = useRef<ComponentRef<typeof View>>(null)
  return (
    <Pressable
      ref={ref}
      testID="head-chip"
      role="button"
      {...data({ kind: 'more' })}
      onPress={(event) => {
        ;(event as { stopPropagation?: () => void }).stopPropagation?.()
        if (menu.ownedBy(MORE_OWNER)) {
          menu.close()
          return
        }
        ref.current?.measureInWindow((x, y, _width, height) => {
          const at = { x, y: y + height + MENU_GAP }
          menu.show(at, undefined, itemsAt(at), { owner: MORE_OWNER })
        })
      }}
      style={styles.chip}
    >
      <Txt style={styles.text}>{ui('head.more')}</Txt>
    </Pressable>
  )
}

function LinksChip({ id }: { id: string }): React.JSX.Element {
  const session = useSession()
  const { sessionSheet } = useControl()
  const dashboard = useAppState((state) => state.dashboard)
  const snapshot = sessionSheet.agents[id]
  const counted = dashboard?.sessions.find((item) => item.conversationId === id)?.capabilities.subagents === true
  useSubagents(id, counted)
  const agents = counted ? (snapshot?.runningCount ?? null) : undefined
  const label = linksChip(sessionLinks(dashboard, session.state.conversations, id), agents)
  return (
    <Pressable
      testID="head-chip"
      role="button"
      {...data({ kind: 'links' })}
      {...instant}
      onPress={() => {
        sessionSheet.open(id)
      }}
      style={(state) => [styles.chip, state.pressed && { transform: [{ scale: motion.pressScale }] }, controlFade]}
    >
      <Txt style={styles.text}>{label}</Txt>
    </Pressable>
  )
}

function sessionItems(rest: SessionChoice[]): MenuItem[] {
  return rest.map((choice) => ({
    label: choice.label,
    run: () => {
      void choice.run()
    },
  }))
}

function ServerActions({ id }: { id: string }): React.JSX.Element | null {
  const { state, api, toast } = useSession()
  const menu = useMenu()
  const confirm = useConfirm()
  const { flows } = useControl()
  if (serverChatOf(state, id) === undefined) return null
  const deps = { env: { state, api, toast }, menu, confirm, move: flows.moveChat }
  const itemsAt = (at: Point): MenuItem[] =>
    serverChatItems(deps, id, at, () => {
      menu.show(at, undefined, itemsAt(at), { owner: MORE_OWNER })
    })
  return <More itemsAt={itemsAt} />
}

function SessionActions({ id }: { id: string }): React.JSX.Element {
  const session = useSession()
  const entry = session.state.dashboard?.sessions.find((item) => item.conversationId === id)
  const rest = entry === undefined ? [] : choicesOf(session, entry)
  return (
    <>
      <LinksChip id={id} />
      {rest.length === 0 ? null : <More itemsAt={() => sessionItems(rest)} />}
    </>
  )
}

export function HeaderActions({ id }: { id: string }): React.JSX.Element {
  const session = useSession()
  useStateVersion()
  useAppState((state) => state.locale)
  const chat = isServerChat(session.state.conversations.get(id))
  return (
    <View testID="head-actions" style={styles.row}>
      {chat ? <ServerActions id={id} /> : <SessionActions id={id} />}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'nowrap', gap: 4 },
  chip: {
    flexShrink: 0,
    ...growing(28),
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: tokens.color.field,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  text: { fontSize: 13, lineHeight: 17.0625 },
})
