import type { ReactNode } from 'react'
import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { data as shown, ui } from '@scherff/client'
import { Segments } from '../flows/Choice'
import type { Option } from '../flows/Choice'
import { compact, useLayout } from '../layout'
import { fade, focusedOf, hoveredOf, slopFor, touchSlop } from '../list/touch'
import { Spinner, useBusy, useLate } from '../shell/Loader'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'

const NARROW_MAX = 760

export function More({ name, open, onPress, testID = 'more' }: { name: string; open: boolean; onPress: () => void; testID?: string }): React.JSX.Element {
  const label = ui('control.more_of', { name })
  return (
    <Pressable
      testID={testID}
      role="button"
      aria-label={label}
      aria-expanded={open}
      accessibilityLabel={label}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      hitSlop={slopFor(30)}
      style={(state) => [
        styles.more,
        (hoveredOf(state) || open) && styles.hot,
        focusedOf(state) && styles.focus,
        fade('background-color', motion.fast, 'ease'),
      ]}
    >
      <Icon color={tokens.color.dim} name="more" size={18} width={2.6} />
    </Pressable>
  )
}

export function useMore(): { open: boolean; toggle: () => void } {
  const [open, setOpen] = useState(false)
  return {
    open,
    toggle: () => {
      setOpen((now) => !now)
    },
  }
}

export function Actions({ children, testID = 'actions-line' }: { children: ReactNode; testID?: string }): React.JSX.Element {
  return (
    <View testID={testID} style={styles.actions}>
      {children}
    </View>
  )
}

export function Track({ on }: { on: boolean }): React.JSX.Element {
  const knob = motion.transitions.switchKnob[0]
  return (
    <View style={[styles.track, on && styles.trackOn]}>
      <View style={[styles.knob, { transform: [{ translateX: on ? 16 : 0 }] }, fade('transform', knob?.duration ?? 0, knob?.easing ?? 'ease')]} />
    </View>
  )
}

interface SwitchRowProps {
  first?: boolean
  testID: string
  label: string
  hint?: string | undefined
  on: boolean
  disabled?: boolean
  onPress: () => unknown
}

export function SwitchRow({ first = false, testID, label, hint, on, disabled = false, onPress }: SwitchRowProps): React.JSX.Element {
  const { busy, run } = useBusy()
  const off = disabled || busy
  return (
    <Pressable
      testID={testID}
      role="switch"
      aria-checked={on}
      aria-label={label}
      accessibilityState={{ checked: on, disabled: off, busy }}
      disabled={off}
      hitSlop={touchSlop}
      {...data({ on: String(on) })}
      onPress={() => {
        void run(() => Promise.resolve(onPress()))
      }}
      style={(state) => [styles.setting, first && styles.first, focusedOf(state) && styles.focus, disabled && styles.off, busy && styles.busy]}
    >
      <View style={styles.settingLine}>
        <Txt style={styles.settingLabel}>{shown(label)}</Txt>
        <Track on={on} />
      </View>
      {hint === undefined ? null : <Txt style={styles.hint}>{shown(hint)}</Txt>}
    </Pressable>
  )
}

interface DetailRowProps {
  testID: string
  extra: Record<string, string>
  title: string
  tag?: string | undefined
  note?: string | undefined
  warn?: boolean
  startOpen?: boolean
  children: ReactNode
}

export function DetailRow({ testID, extra, title, tag, note, warn = false, startOpen = false, children }: DetailRowProps): React.JSX.Element {
  const [picked, setPicked] = useState<boolean | undefined>(undefined)
  const open = picked ?? startOpen
  return (
    <View testID={testID} {...data(extra)} style={styles.setting}>
      <Pressable
        testID="detail-toggle"
        role="button"
        aria-expanded={open}
        accessibilityState={{ expanded: open }}
        onPress={() => {
          setPicked(!open)
        }}
        style={(state) => [styles.detail, hoveredOf(state) && styles.pressHot, focusedOf(state) && styles.focus, fade('background-color', motion.fast, 'ease')]}
      >
        <Txt numberOfLines={1} style={styles.detailTitle}>
          {shown(title)}
        </Txt>
        {tag === undefined ? null : <Tag testID="detail-tag">{shown(tag)}</Tag>}
        <Txt testID="detail-note" numberOfLines={1} style={[styles.detailNote, warn && styles.warn]}>
          {shown(note ?? '')}
        </Txt>
        <View style={open ? styles.turned : undefined}>
          <Icon color={tokens.color.dim} name="chev" size={16} width={1.7} />
        </View>
      </Pressable>
      {open ? <View style={styles.detailBody}>{children}</View> : null}
    </View>
  )
}

export function Tag({ children, testID = 'tag' }: { children: ReactNode; testID?: string }): React.JSX.Element {
  return (
    <Txt testID={testID} numberOfLines={1} style={styles.tag}>
      {children}
    </Txt>
  )
}

interface SegmentRowProps {
  first?: boolean
  testID: string
  label: string
  options: Option[]
  value: string
  onChange: (value: string) => Promise<unknown>
}

export function SegmentRow({ first = false, testID, label, options, value, onChange }: SegmentRowProps): React.JSX.Element {
  const { busy, run } = useBusy()
  const narrow = compact(useLayout(), NARROW_MAX)
  return (
    <View testID={`${testID}-row`} style={[styles.setting, styles.segmentRow, narrow && styles.segmentRowNarrow, first && styles.first]}>
      <Txt style={styles.segmentLabel}>{shown(label)}</Txt>
      <View style={[styles.segments, narrow && styles.segmentsNarrow, busy && styles.busy]}>
        <Segments
          id={testID}
          label={label}
          options={options}
          value={value}
          busy={busy}
          onChange={(next) => {
            void run(() => onChange(next))
          }}
        />
      </View>
    </View>
  )
}

interface PressRowProps {
  testID: string
  label: string
  note?: string | undefined
  danger?: boolean
  onPress: () => Promise<unknown>
}

export function PressRow({ testID, label, note, danger = false, onPress }: PressRowProps): React.JSX.Element {
  const { busy, run } = useBusy()
  const late = useLate(busy)
  return (
    <Pressable
      testID={testID}
      role="button"
      accessibilityState={{ disabled: busy, busy }}
      disabled={busy}
      onPress={() => {
        void run(onPress)
      }}
      style={(state) => [
        styles.setting,
        hoveredOf(state) && styles.pressHot,
        focusedOf(state) && styles.focus,
        fade('background-color', motion.fast, 'ease'),
        busy && styles.busy,
      ]}
    >
      <View style={styles.settingLine}>
        <Txt testID="row-label" style={[styles.settingLabel, danger && styles.danger]}>
          {shown(label)}
        </Txt>
        {note === undefined ? null : <Tag testID="row-note">{shown(note)}</Tag>}
        {busy && late ? <Spinner color={tokens.color.text} style={styles.spinner} /> : <Icon color={tokens.color.dim} name="right" size={16} width={1.7} />}
      </View>
    </Pressable>
  )
}

const small = { fontSize: 13, lineHeight: 17.0625 }

const styles = StyleSheet.create({
  more: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  hot: { backgroundColor: tokens.color.hover2 },
  focus: { outlineWidth: 2, outlineStyle: 'solid', outlineColor: tokens.color.accent, outlineOffset: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 6, paddingBottom: 8 },
  track: { width: 38, height: 22, borderRadius: 11, padding: 3, backgroundColor: tokens.color.swOff, flexShrink: 0 },
  trackOn: { backgroundColor: tokens.color.accent },
  knob: { width: 16, height: 16, borderRadius: 8, backgroundColor: tokens.color.onAccent },
  setting: { paddingVertical: 4, borderTopWidth: 1, borderTopColor: tokens.color.line },
  settingLine: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 38 },
  settingLabel: { flex: 1, minWidth: 0 },
  hint: { color: tokens.color.dim, ...small, paddingBottom: 6, paddingRight: 50 },
  off: { opacity: 0.5 },
  busy: { opacity: 0.75 },
  first: { borderTopWidth: 0 },
  segmentRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  segmentRowNarrow: { flexDirection: 'column', alignItems: 'stretch', gap: 6, paddingVertical: 8 },
  segmentLabel: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  segments: { width: 340 },
  segmentsNarrow: { width: '100%' },
  pressHot: { backgroundColor: tokens.color.hover },
  danger: { color: tokens.color.err },
  spinner: { width: 16, height: 16 },
  detail: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 38, borderRadius: 10, paddingHorizontal: 8, marginHorizontal: -8 },
  detailTitle: { fontWeight: '500', flexShrink: 1, minWidth: 0 },
  detailNote: { flex: 1, minWidth: 0, textAlign: 'right', color: tokens.color.dim, ...small },
  detailBody: { gap: 6, paddingTop: 2, paddingBottom: 10 },
  warn: { color: tokens.color.warn },
  turned: { transform: [{ rotate: '180deg' }] },
  tag: { color: tokens.color.dim, ...small, flexShrink: 0 },
})
