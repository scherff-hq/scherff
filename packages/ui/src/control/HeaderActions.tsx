import { useRef } from 'react'
import type { ComponentRef } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { choicesOf, data as shown, isServerChat, levelName, modelGroups, modelTitle, perform, linksChip, serverChatOf, sessionLinks, ui } from '@scherff/client'
import type { ActionEnv, Entry, ModelGroup, SessionChoice, Shown } from '@scherff/client'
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

type OpenMenu = (title: Shown, items: MenuItem[], back: () => void) => void

function modelItems(env: ActionEnv, entry: Entry, open: OpenMenu, back: () => void): MenuItem[] {
  const { models, model, conversationId } = entry
  if (models === undefined) return []
  const item = (id: string, label: Shown): MenuItem => ({
    label,
    current: id === model,
    run: () => void perform(env, { type: 'session.setModel', conversationId, model: id }),
  })
  const groupItem = ({ name, levels }: ModelGroup): MenuItem => {
    const [only, ...more] = levels
    if (only !== undefined && more.length === 0) return item(only.id, modelTitle(models, only.id))
    const pickLevel = (): void => {
      open(
        shown(`${name} · ${ui('models.level')}`),
        levels.map(({ id, level }) => item(id, level === undefined ? modelTitle(models, id) : levelName(level))),
        run,
      )
    }
    return { label: shown(name), current: levels.some(({ id }) => id === model), keep: true, run: pickLevel }
  }
  const run = (): void => {
    open(ui('server.change_model'), modelGroups(models).map(groupItem), back)
  }
  const label = model === undefined ? ui('server.change_model') : ui('models.current', { model: modelTitle(models, model) })
  return [{ label, keep: true, disabled: entry.status !== 'idle', run }]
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
  const menu = useMenu()
  const itemsAt = (at: Point): MenuItem[] => {
    if (entry === undefined) return []
    const back = (): void => {
      menu.show(at, undefined, itemsAt(at), { owner: MORE_OWNER })
    }
    const open: OpenMenu = (title, items, previous) => {
      menu.show(at, title, items, { back: previous, owner: MORE_OWNER })
    }
    const models = modelItems(session, entry, open, back)
    return [...models, ...sessionItems(choicesOf(session, entry))]
  }
  return (
    <>
      <LinksChip id={id} />
      {itemsAt({ x: 0, y: 0 }).length === 0 ? null : <More itemsAt={itemsAt} />}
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
