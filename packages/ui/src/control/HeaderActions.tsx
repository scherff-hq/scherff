import { useRef } from 'react'
import type { ComponentRef } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { choicesOf, linksChip, sessionLinks, ui } from '@scherff/client'
import type { SessionChoice } from '@scherff/client'
import { useMenu } from '../list/Menu'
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

function More({ rest }: { rest: SessionChoice[] }): React.JSX.Element {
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
          menu.show(
            { x, y: y + height + MENU_GAP },
            undefined,
            rest.map((choice) => ({
              label: choice.label,
              run: () => {
                void choice.run()
              },
            })),
            { owner: MORE_OWNER },
          )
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

export function HeaderActions({ id }: { id: string }): React.JSX.Element {
  const session = useSession()
  useStateVersion()
  useAppState((state) => state.locale)
  const entry = session.state.dashboard?.sessions.find((item) => item.conversationId === id)
  const rest = entry === undefined ? [] : choicesOf(session, entry)
  return (
    <View testID="head-actions" style={styles.row}>
      <LinksChip id={id} />
      {rest.length === 0 ? null : <More rest={rest} />}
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
