import { useRef } from 'react'
import type { ComponentRef } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { choicesOf, ui } from '@scherff/client'
import type { Entry, SessionChoice } from '@scherff/client'
import { useMenu } from '../list/Menu'
import { useStateVersion } from '../list/useVersion'
import { Spinner, useBusy, useLate } from '../shell/Loader'
import { useAppState, useSession } from '../session'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { controlFade, instant } from './parts'
import { growing } from '../list/touch'

const VISIBLE_CHIPS = 3
const MENU_GAP = 4
const MORE_OWNER = 'head-more'

function Chip({ kind, label, onPress }: { kind: string; label: React.ReactNode; onPress: () => unknown }): React.JSX.Element {
  const { busy, run } = useBusy()
  const late = useLate(busy)
  return (
    <Pressable
      testID="head-chip"
      role="button"
      {...data({ kind })}
      accessibilityState={{ disabled: busy, busy }}
      disabled={busy}
      {...instant}
      onPress={() => {
        void run(() => Promise.resolve(onPress()))
      }}
      style={(state) => [styles.chip, state.pressed && { transform: [{ scale: motion.pressScale }] }, controlFade, busy && { opacity: 0.75 }]}
    >
      <Txt style={[styles.text, busy && late && { opacity: 0 }]}>{label}</Txt>
      {busy ? <Spinner color={tokens.color.text} style={styles.center} /> : null}
    </Pressable>
  )
}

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

function chipsOf(session: ReturnType<typeof useSession>, entry: Entry): React.JSX.Element[] {
  const all = choicesOf(session, entry)
  const shown = all.filter((choice) => choice.primary).slice(0, VISIBLE_CHIPS)
  const rest = all.filter((choice) => !shown.includes(choice))
  const chips = shown.map((choice) => <Chip key={choice.kind} kind={choice.kind} label={choice.label} onPress={choice.run} />)
  return rest.length === 0 ? chips : [...chips, <More key="more" rest={rest} />]
}

export function HeaderActions({ id }: { id: string }): React.JSX.Element | null {
  const session = useSession()
  useStateVersion()
  useAppState((state) => state.locale)
  const entry = session.state.dashboard?.sessions.find((item) => item.conversationId === id)
  if (entry === undefined) return null
  return (
    <View testID="head-actions" style={styles.row}>
      {chipsOf(session, entry)}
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
  center: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
})
