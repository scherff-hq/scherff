import { useState } from 'react'
import type { ReactNode } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'
import { ui } from '@scherff/client'
import type { FolderActions } from '@scherff/client'
import { useLayout } from '../layout'
import { useAppState } from '../session'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { Glass } from './Glass'
import { fade, growing, hoveredOf, touchSlop } from './touch'

const SWITCH_HEIGHT = 36
const THUMB_INSET = 2
const WIDE_FONT = 1.5

function LiveSwitch({ actions }: { actions: FolderActions }): React.JSX.Element {
  const liveOnly = useAppState((state) => state.prefs.liveOnly)
  const [width, setWidth] = useState(0)
  const knob = motion.transitions.switchKnob[0]
  const half = Math.max(0, width / 2 - THUMB_INSET)
  const label = (text: string, side: 'left' | 'right', thumb: boolean): React.JSX.Element => (
    <View
      style={[
        styles.segment,
        { width: half },
        side === 'left' ? { left: THUMB_INSET } : { right: THUMB_INSET },
        thumb && { backgroundColor: tokens.color.accent },
      ]}
    >
      <Txt style={{ color: thumb ? tokens.color.onAccent : tokens.color.dim, fontSize: 14, lineHeight: 18, fontWeight: '500' }}>{text}</Txt>
    </View>
  )
  const all = ui('list.live_all')
  const live = ui('list.live_short')
  return (
    <View style={styles.liveRow}>
      <Pressable
        testID="livesw"
        role="switch"
        aria-checked={liveOnly}
        aria-label={ui('list.live_switch')}
        onLayout={(event) => {
          setWidth(event.nativeEvent.layout.width)
        }}
        onPress={() => {
          void actions.setGlobalLive(!liveOnly)
        }}
        style={styles.livesw}
      >
        {label(liveOnly ? all : live, liveOnly ? 'left' : 'right', false)}
        <View
          testID="livesw-thumb"
          style={[
            styles.segment,
            {
              left: THUMB_INSET,
              width: half,
              backgroundColor: tokens.color.accent,
              transform: [{ translateX: liveOnly ? half + THUMB_INSET : 0 }],
            },
            fade('transform', knob?.duration ?? 0, knob?.easing ?? 'ease'),
          ]}
        >
          <Txt testID="livesw-label" style={{ color: tokens.color.onAccent, fontSize: 14, lineHeight: 18, fontWeight: '500' }}>
            {liveOnly ? live : all}
          </Txt>
        </View>
      </Pressable>
    </View>
  )
}

function RoundButton({ id, label, name, onPress }: { id: string; label: string; name: 'folderPlus' | 'plus'; onPress: () => void }): React.JSX.Element {
  return (
    <Pressable
      testID={id}
      role="button"
      aria-label={label}
      hitSlop={touchSlop}
      onPress={onPress}
      style={(state) => [styles.round, hoveredOf(state) && { backgroundColor: tokens.color.hover }]}
    >
      <Icon name={name} size={18} color={tokens.color.dim} />
    </Pressable>
  )
}

export function Header({
  query,
  onQuery,
  actions,
  onNewSession,
  lead,
  rail,
}: {
  query: string
  onQuery: (text: string) => void
  actions: FolderActions
  onNewSession: () => void
  lead?: ReactNode
  rail: boolean
}): React.JSX.Element {
  const [focused, setFocused] = useState(false)
  const { fontScale } = useLayout()
  return (
    <View testID="lhead" style={[styles.head, rail && styles.railHead]}>
      {lead}
      {rail ? null : (
        <View style={[styles.field, fontScale >= WIDE_FONT && styles.fieldWide, focused && { borderColor: tokens.color.accent }]}>
          <View style={styles.glass}>
            <Glass />
          </View>
          <TextInput
            testID="search"
            role="searchbox"
            inputMode="search"
            autoComplete="off"
            autoCorrect={false}
            placeholder={ui('list.search')}
            placeholderTextColor={tokens.color.dim}
            value={query}
            onChangeText={onQuery}
            onFocus={() => {
              setFocused(true)
            }}
            onBlur={() => {
              setFocused(false)
            }}
            style={styles.input}
          />
        </View>
      )}
      <RoundButton id="newfolder" label={ui('folder.new')} name="folderPlus" onPress={() => void actions.create(null)} />
      <RoundButton id="newsession" label={ui('list.new_session')} name="plus" onPress={onNewSession} />
      {rail ? null : <LiveSwitch actions={actions} />}
    </View>
  )
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, paddingTop: 8, paddingHorizontal: 10, paddingBottom: 4 },
  railHead: { flexDirection: 'column', flexWrap: 'nowrap', justifyContent: 'center', paddingTop: 8, paddingHorizontal: 0, paddingBottom: 4 },
  field: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 120,
    minWidth: 120,
    ...growing(42),
    borderWidth: 2,
    borderColor: 'transparent',
    borderRadius: 21,
    backgroundColor: tokens.color.search,
    justifyContent: 'center',
  },
  fieldWide: { flexBasis: '100%', minWidth: '100%' },
  glass: { position: 'absolute', left: 9, top: 0, bottom: 0, justifyContent: 'center', pointerEvents: 'none' },
  input: {
    flex: 1,
    minWidth: 0,
    height: '100%',
    paddingLeft: 38,
    paddingRight: 14,
    paddingVertical: 0,
    color: tokens.color.text,
    fontFamily: tokens.font.family,
    fontSize: tokens.font.size,
    outlineWidth: 0,
  },
  liveRow: { flexBasis: '100%', flexGrow: 0, flexShrink: 0, paddingHorizontal: 10, marginTop: 4, marginBottom: 2 },
  livesw: {
    height: SWITCH_HEIGHT,
    borderRadius: 18,
    backgroundColor: tokens.color.field,
    overflow: 'hidden',
  },
  segment: { position: 'absolute', top: THUMB_INSET, bottom: THUMB_INSET, alignItems: 'center', justifyContent: 'center', borderRadius: 16 },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
})
