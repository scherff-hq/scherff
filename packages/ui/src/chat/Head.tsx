import { useRef } from 'react'
import type { ComponentRef, ReactNode } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import type { ViewStyle } from 'react-native'
import { avatarClass, headInfo, initials, select, titleOf, ui } from '@scherff/client'
import type { State } from '@scherff/client'
import { useLayout } from '../layout'
import { Avatar } from '../list/Avatar'
import { RoundButton } from '../list/RoundButton'
import { usePane } from '../panes/context'
import { useGrab } from '../panes/grab'
import { useAppState, useSession } from '../session'
import { floating } from '../shell/floating'
import { tokens } from '../theme/tokens'
import { slopFor } from '../list/touch'
import { Icon } from '../ui/Icon'
import { HeadQuota } from './HeadQuota'
import { Tip } from './Tip'
import { useKeyboard } from '../ui/keyboard'
import { useSafeInsets } from '../ui/safe'
import type { Insets } from '../ui/safe'
import { Txt } from '../ui/Txt'

const selectHead = (id: string) => (state: State) => {
  const conversation = state.conversations.get(id)
  if (conversation === undefined) return undefined
  const info = headInfo(state, conversation)
  return `${titleOf(conversation)}\u0000${info.sub}\u0000${String(info.live)}\u0000${state.locale}\u0000${String(state.prefs.pinned.includes(id))}`
}

function PinButton({ id, pinned }: { id: string; pinned: boolean }): React.JSX.Element {
  const { state, api } = useSession()
  const label = ui(pinned ? 'conversation.unpin' : 'conversation.pin')
  return (
    <Tip text={label}>
      <Pressable
        testID="chat-pin"
        accessibilityLabel={label}
        aria-label={label}
        role="button"
        onPress={() => {
          const rest = state.prefs.pinned.filter((other) => other !== id)
          void api.setPrefs({ pinned: pinned ? rest : [...rest, id] })
        }}
        hitSlop={slopFor(40)}
        style={styles.icon}
      >
        <Icon color={pinned ? tokens.color.accentL : tokens.color.dim} name="pin" size={24} width={1.7} />
      </Pressable>
    </Tip>
  )
}

function CloseButton({ onPress }: { onPress: () => void }): React.JSX.Element {
  return (
    <RoundButton
      testID="pane-close"
      label={ui('pane.close')}
      name="close"
      onPress={onPress}
      rest={tokens.color.dim}
      hot={tokens.color.text}
      hoverBackground={tokens.color.hover}
      slop={40}
    />
  )
}

function BackButton(): React.JSX.Element {
  const { state } = useSession()
  return (
    <Pressable
      testID="chat-back"
      accessibilityLabel={ui('chat.back')}
      aria-label={ui('chat.back')}
      role="button"
      onPress={() => {
        select(state, undefined)
      }}
      hitSlop={slopFor(36)}
      style={[styles.back, { marginLeft: floating.narrow.backMarginLeft }]}
    >
      <Icon color={tokens.color.text} name="left" size={20} />
    </Pressable>
  )
}

const LANDSCAPE_HEAD = 48

const wideFrame: ViewStyle = { ...floating.wide.header, width: floating.wide.width, maxWidth: floating.wide.maxWidth, alignSelf: 'center', zIndex: 3 }

function narrowFrame(safe: Insets, short: boolean): ViewStyle {
  return {
    flexWrap: floating.narrow.headerWrap,
    paddingTop: 6 + safe.top,
    paddingBottom: 6,
    minHeight: short ? LANDSCAPE_HEAD : 56,
    paddingLeft: 14 + safe.left,
    paddingRight: 14 + safe.right,
    borderBottomWidth: 1,
  }
}

export function Head({ id, actions, icons }: { id: string; actions?: ReactNode; icons?: ReactNode }): React.JSX.Element | null {
  const { state } = useSession()
  const layout = useLayout()
  const narrow = layout.mode === 'narrow'
  const typing = useKeyboard().open
  const short = layout.phoneLandscape
  const safe = useSafeInsets()
  const key = useAppState(selectHead(id))
  const pane = usePane()
  const ref = useRef<ComponentRef<typeof View>>(null)
  useGrab(ref, id, pane.split)
  const conversation = state.conversations.get(id)
  if (key === undefined || conversation === undefined) return null
  if (short && typing) return null
  const info = headInfo(state, conversation)
  const title = titleOf(conversation)
  const pinned = state.prefs.pinned.includes(id)
  const frame: ViewStyle = narrow ? narrowFrame(safe, short) : wideFrame
  return (
    <View ref={ref} testID="chat-head" style={[styles.head, frame, pane.split && styles.inPane]}>
      {narrow ? <BackButton /> : null}
      <Avatar avatar={avatarClass(id)} initials={initials(title, state.locale)} size={40} closed={false} dot={false} dotBorder={tokens.color.panel} />
      <View style={styles.mid}>
        <Txt role="heading" aria-level={2} numberOfLines={narrow ? 2 : 1} style={styles.title}>
          {title}
        </Txt>
        <Txt testID="chat-sub" numberOfLines={1} style={[styles.sub, info.live && { color: tokens.color.accentL }]}>
          {info.sub}
        </Txt>
        <HeadQuota id={id} place="below" />
      </View>
      <HeadQuota id={id} place="beside" />
      {actions === undefined ? null : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={[styles.actions, narrow ? { order: floating.narrow.actionsOrder, flexBasis: floating.narrow.actionsBasis } : { maxWidth: '50%' }] as never}
        >
          {actions}
        </ScrollView>
      )}
      {icons}
      {pane.split ? <CloseButton onPress={pane.close} /> : <PinButton id={id} pinned={pinned} />}
    </View>
  )
}

const styles = StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 56,
    paddingVertical: 6,
    paddingHorizontal: 14,
    backgroundColor: tokens.color.panel,
    borderBottomColor: tokens.color.line,
  },
  inPane: { marginTop: 8 },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 18 },
  mid: { flex: 1, minWidth: 90 },
  title: { color: tokens.color.text, fontWeight: '500', fontSize: 16, lineHeight: 21 },
  sub: { color: tokens.color.dim, fontSize: 14, lineHeight: 18 },
  actions: { flexGrow: 0, flexShrink: 1 },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
})
