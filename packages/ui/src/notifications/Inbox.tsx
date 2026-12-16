import { useCallback, useEffect, useRef } from 'react'
import type { ComponentRef } from 'react'
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { listTime, markNotificationsRead, notificationCount, notificationView, select, ui } from '@scherff/client'
import type { Notification, NotificationGroup } from '@scherff/client'
import { compact, useLayout } from '../layout'
import { fade, hoveredOf, slopFor } from '../list/touch'
import { markOpening } from '../list/useVersion'
import { useAppState, useSession } from '../session'
import { useNow } from '../shell/useNow'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { sheetStyles } from '../ui/sheet'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { framePadding } from '../ui/edges'
import { useSafeInsets } from '../ui/safe'
import { useBack } from '../ui/useBack'
import { useToast } from '../shell/Toast'
import { useControl } from '../control/context'
import { useNotifications } from './context'

const NARROW_MAX = 760
const PREVIEW_LINES = 2

interface Focusable {
  focus?: () => void
}

function Urgent({ item, onPress }: { item: Notification; onPress: () => void }): React.JSX.Element {
  return (
    <Pressable
      testID="notify-urgent"
      role="button"
      {...data({ id: item.id })}
      onPress={onPress}
      style={(state) => [styles.urgent, hoveredOf(state) && { backgroundColor: tokens.color.hover2 }, fade('background-color', motion.fast, 'ease')]}
    >
      <Txt testID="notify-urgent-text" numberOfLines={PREVIEW_LINES} style={styles.preview}>
        {item.preview}
      </Txt>
    </Pressable>
  )
}

function Row({ group, onPress }: { group: NotificationGroup; onPress: () => void }): React.JSX.Element {
  const locale = useAppState((state) => state.locale)
  const now = useNow()
  return (
    <Pressable
      testID="notify-row"
      role="button"
      {...data({ id: group.conversationId })}
      onPress={onPress}
      style={(state) => [styles.row, hoveredOf(state) && { backgroundColor: tokens.color.hover2 }, fade('background-color', motion.fast, 'ease')]}
    >
      <View style={styles.top}>
        <Txt testID="notify-row-title" numberOfLines={1} style={styles.rowTitle}>
          {group.title}
        </Txt>
        <Txt testID="notify-row-time" style={styles.time}>
          {listTime(locale, group.at, now)}
        </Txt>
      </View>
      <View style={styles.top}>
        <Txt testID="notify-row-preview" numberOfLines={PREVIEW_LINES} style={[styles.preview, styles.grow]}>
          {group.preview}
        </Txt>
        {group.count > 1 ? (
          <View style={styles.count}>
            <Txt testID="notify-row-count" style={styles.countText}>
              {ui('notify.count', { count: group.count })}
            </Txt>
          </View>
        ) : null}
      </View>
    </Pressable>
  )
}

function Body({ close }: { close: () => void }): React.JSX.Element {
  const { state } = useSession()
  const { openSantral } = useControl()
  useAppState((value) => JSON.stringify(notificationView(value)))
  useAppState((value) => value.locale)
  const view = notificationView(state)
  const empty = view.urgent.length === 0 && view.groups.length === 0
  return (
    <View style={styles.body}>
      {view.urgent.length === 0 ? null : (
        <View style={styles.section}>
          <Txt testID="notify-urgent-label" style={styles.label}>
            {ui('notify.urgent')}
          </Txt>
          {view.urgent.map((item) => (
            <Urgent
              key={item.id}
              item={item}
              onPress={() => {
                close()
                openSantral()
              }}
            />
          ))}
        </View>
      )}
      {view.groups.map((group) => (
        <Row
          key={group.conversationId}
          group={group}
          onPress={() => {
            close()
            markOpening(state)
            select(state, group.conversationId)
          }}
        />
      ))}
      {empty ? (
        <Txt testID="notify-empty" style={styles.empty}>
          {ui('notify.empty')}
        </Txt>
      ) : null}
    </View>
  )
}

function ReadAll(): React.JSX.Element | null {
  const { state, api } = useSession()
  const toast = useToast()
  const count = useAppState((value) => notificationCount(value))
  useAppState((value) => value.locale)
  const run = useCallback(async (): Promise<void> => {
    if (!(await markNotificationsRead(state, api))) toast(ui('list.failed'), 'error')
  }, [state, api, toast])
  if (count === 0) return null
  const label = ui('notify.read_all')
  return (
    <Pressable
      testID="notify-read-all"
      role="button"
      aria-label={label}
      accessibilityLabel={label}
      onPress={() => void run()}
      hitSlop={slopFor(40)}
      style={(press) => [styles.readAll, hoveredOf(press) && { backgroundColor: tokens.color.hover }, fade('background-color', motion.fast, 'ease')]}
    >
      <Txt testID="notify-read-all-text" numberOfLines={1} style={styles.readAllText}>
        {label}
      </Txt>
    </Pressable>
  )
}

function Head({ close }: { close: () => void }): React.JSX.Element {
  const label = ui('notify.dismiss')
  return (
    <View testID="notify-head" style={styles.head}>
      <Txt role="heading" aria-level={2} testID="notify-title" style={styles.title}>
        {ui('notify.title')}
      </Txt>
      <ReadAll />
      <Pressable
        testID="notify-close"
        role="button"
        aria-label={label}
        accessibilityLabel={label}
        onPress={close}
        hitSlop={slopFor(40)}
        style={(state) => [styles.close, hoveredOf(state) && { backgroundColor: tokens.color.hover }, fade('background-color', motion.fast, 'ease')]}
      >
        {(state) => <Icon color={hoveredOf(state) ? tokens.color.text : tokens.color.dim} name="close" size={22} width={1.7} />}
      </Pressable>
    </View>
  )
}

function Sheet({ close }: { close: () => void }): React.JSX.Element {
  const narrow = compact(useLayout(), NARROW_MAX)
  const safe = useSafeInsets()
  const modal = useRef<ComponentRef<typeof View>>(null)
  useEffect(() => {
    ;(modal.current as unknown as Focusable | null)?.focus?.()
  }, [])
  useBack(true, close)
  const backdrop = Platform.OS === 'web' ? { onMouseDown: close } : { onPress: close }
  const keys: object =
    Platform.OS === 'web'
      ? {
          onKeyDown: (event: { key: string }) => {
            if (event.key === 'Escape') close()
          },
        }
      : {}
  return (
    <View
      ref={modal}
      testID="notify-inbox"
      role="dialog"
      tabIndex={-1}
      {...keys}
      style={[sheet.layer, narrow && sheet.layerNarrow, narrow && { ...framePadding(safe), paddingBottom: safe.bottom }]}
    >
      <Pressable testID="notify-backdrop" aria-hidden {...backdrop} style={sheet.backdrop} />
      <View testID="notify-sheet" style={[sheet.sheet, narrow && sheet.sheetNarrow]}>
        <Head close={close} />
        <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
          <Body close={close} />
        </ScrollView>
      </View>
    </View>
  )
}

export function Inbox(): React.JSX.Element | null {
  const { open, close } = useNotifications()
  return open ? <Sheet close={close} /> : null
}

const sheet = sheetStyles(560)

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6, paddingHorizontal: 8, gap: 4 },
  title: { fontWeight: '600', paddingLeft: 8, flex: 1, minWidth: 0 },
  readAll: { height: 40, borderRadius: 20, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', flexShrink: 1 },
  readAllText: { fontSize: 13, lineHeight: 17.0625, color: tokens.color.accentL },
  close: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { paddingBottom: 12, paddingHorizontal: 12 },
  body: { gap: 8 },
  section: { gap: 8 },
  label: { fontSize: 12, lineHeight: 15.75, color: tokens.color.warn, paddingHorizontal: 4 },
  urgent: { backgroundColor: tokens.color.warnBg, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14 },
  row: { backgroundColor: tokens.color.field, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14, gap: 4 },
  top: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  rowTitle: { fontWeight: '500', flex: 1, minWidth: 0 },
  time: { fontSize: 12, lineHeight: 15.75, color: tokens.color.dim, flexShrink: 0 },
  preview: { fontSize: 13, lineHeight: 17.0625, color: tokens.color.dim },
  grow: { flex: 1, minWidth: 0 },
  count: { borderRadius: 9, paddingVertical: 2, paddingHorizontal: 8, backgroundColor: tokens.color.accentBg, flexShrink: 0 },
  countText: { fontSize: 12, lineHeight: 15.75, color: tokens.color.accentL },
  empty: { color: tokens.color.dim, textAlign: 'center', paddingVertical: 24 },
})
