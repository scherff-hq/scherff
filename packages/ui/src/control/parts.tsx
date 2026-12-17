import { useState } from 'react'
import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import type { StyleProp, ViewStyle } from 'react-native'
import { Tip } from '../chat/Tip'
import { fade, focusedOf, hoveredOf, slopFor } from '../list/touch'
import { Spinner, useBusy, useLate } from '../shell/Loader'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { ui } from '@scherff/client'
import type { IconName } from '@scherff/client'
import { Icon } from '../ui/Icon'
import { useAppState } from '../session'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'

const FAST = motion.fast

export const listStyles = StyleSheet.create({
  page: { flexDirection: 'column', gap: 12 },
  row: { flexDirection: 'column', gap: 4, paddingVertical: 9, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 10 },
  title: { fontWeight: '500', flex: 1, minWidth: 0 },
})

const COLOR_PROPS = ['background-color', 'color', 'border-color', 'opacity']

export const controlFade = {
  transitionProperty: [...COLOR_PROPS, 'transform'].join(', '),
  transitionDuration: `${String(FAST)}ms`,
  transitionTimingFunction: [...COLOR_PROPS.map(() => 'ease'), motion.easeCss].join(', '),
} as ViewStyle

export const instant: object = { delayPressIn: 0 }

export interface DbtnProps {
  label: ReactNode
  onPress: () => unknown
  testID?: string
  kind?: string
  small?: boolean
  danger?: boolean
  pending?: boolean
  disabled?: boolean
  extra?: Record<string, string>
  style?: StyleProp<ViewStyle>
}

export function Dbtn({ label, onPress, testID, kind, small, danger, pending, disabled, extra, style }: DbtnProps): React.JSX.Element {
  const { busy, run } = useBusy()
  const on = busy || pending === true
  const late = useLate(on)
  return (
    <Pressable
      testID={testID}
      role="button"
      accessibilityState={{ disabled: on || disabled === true, busy: on }}
      disabled={on || disabled === true}
      {...instant}
      {...data({ ...(kind === undefined ? {} : { kind }), ...extra })}
      onPress={() => {
        void run(() => Promise.resolve(onPress()))
      }}
      style={(state) => [
        styles.btn,
        small && styles.small,
        hoveredOf(state) && styles.hot,
        state.pressed && styles.active,
        controlFade,
        on && styles.disabled,
        disabled === true && styles.off,
        style,
      ]}
    >
      {(state) => (
        <>
          <Txt
            style={[
              styles.text,
              small && styles.textSmall,
              danger === true && { color: tokens.color.err },
              state.pressed && { color: tokens.color.onAccent },
              on && late && styles.hidden,
            ]}
          >
            {label}
          </Txt>
          {on ? <Spinner color={tokens.color.text} style={styles.center} /> : null}
        </>
      )}
    </Pressable>
  )
}

export function IconBtn({
  icon,
  label,
  onPress,
  testID,
  danger,
}: {
  icon: IconName
  label: string
  onPress: () => unknown
  testID: string
  danger?: boolean
}): React.JSX.Element {
  const { busy, run } = useBusy()
  return (
    <Tip text={label}>
      <Pressable
        testID={testID}
        role="button"
        aria-label={label}
        accessibilityLabel={label}
        accessibilityState={{ disabled: busy, busy }}
        disabled={busy}
        {...instant}
        onPress={() => {
          void run(() => Promise.resolve(onPress()))
        }}
        hitSlop={slopFor(34)}
        style={(state) => [
          styles.iconBtn,
          hoveredOf(state) && { backgroundColor: tokens.color.hover },
          focusedOf(state) && styles.iconFocus,
          fade('background-color', FAST, 'ease'),
          busy && styles.disabled,
        ]}
      >
        {(state) => (
          <Icon color={danger === true ? tokens.color.err : hoveredOf(state) ? tokens.color.text : tokens.color.dim} name={icon} size={18} width={1.7} />
        )}
      </Pressable>
    </Tip>
  )
}

function useUpper(text: string): string {
  const locale = useAppState((state) => state.locale)
  return text.toLocaleUpperCase(locale)
}

function Heading({ title }: { title: string }): React.JSX.Element {
  const upper = useUpper(title)
  return (
    <Txt role="heading" aria-level={3} style={styles.heading}>
      {upper}
    </Txt>
  )
}

export function Section({ title, children, testID }: { title?: string | undefined; children: ReactNode; testID?: string }): React.JSX.Element {
  return (
    <View testID={testID ?? 'section'} style={styles.section}>
      {title === undefined ? null : <Heading title={title} />}
      {children}
    </View>
  )
}

function Fold({
  title,
  open,
  onToggle,
  label,
  children,
  testID = 'fold',
}: {
  title: string
  open: boolean
  onToggle: () => void
  label: string
  children: ReactNode
  testID?: string
}): React.JSX.Element {
  const upper = useUpper(title)
  return (
    <View testID={testID} {...data({ open: String(open) })} style={styles.section}>
      <Pressable
        testID={`${testID}-toggle`}
        role="button"
        aria-label={label}
        aria-expanded={open}
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        {...instant}
        onPress={onToggle}
        hitSlop={slopFor(30)}
        style={styles.foldHead}
      >
        <Txt style={styles.foldTitle}>{upper}</Txt>
        <View style={open ? styles.foldOpen : undefined}>
          <Icon color={tokens.color.dim} name="chev" size={16} width={1.7} />
        </View>
      </Pressable>
      {open ? <View style={styles.foldBody}>{children}</View> : null}
    </View>
  )
}

export function Foldable({
  title,
  kind,
  defaultOpen,
  children,
  testID,
}: {
  title: string
  kind: 'archive' | 'section'
  defaultOpen: boolean
  children: ReactNode
  testID: string
}): React.JSX.Element {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <Fold
      testID={testID}
      title={title}
      label={ui(`${kind}.${open ? 'collapse' : 'expand'}`)}
      open={open}
      onToggle={() => {
        setOpen(!open)
      }}
    >
      {children}
    </Fold>
  )
}

export function None({ children, testID = 'none' }: { children: ReactNode; testID?: string }): React.JSX.Element {
  return (
    <Txt testID={testID} style={styles.none}>
      {children}
    </Txt>
  )
}

export function Bar({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }): React.JSX.Element {
  return <View style={[styles.bar, style]}>{children}</View>
}

export function Chip({ children, testID = 'chip' }: { children: ReactNode; testID?: string }): React.JSX.Element {
  return (
    <View testID={testID} style={styles.chip}>
      <Txt style={styles.chipText}>{children}</Txt>
    </View>
  )
}

export function Remove({ onPress, label, testID }: { onPress: () => unknown; label: string; testID: string }): React.JSX.Element {
  const { busy, run } = useBusy()
  return (
    <Pressable
      testID={testID}
      role="button"
      aria-label={label}
      accessibilityLabel={label}
      accessibilityState={{ disabled: busy, busy }}
      disabled={busy}
      onPress={() => {
        void run(() => Promise.resolve(onPress()))
      }}
      hitSlop={slopFor(30)}
      style={(state) => [
        styles.remove,
        hoveredOf(state) && { backgroundColor: tokens.color.hover },
        fade('background-color', FAST, 'ease'),
        busy && styles.disabled,
      ]}
    >
      {(state) => <Icon color={hoveredOf(state) ? tokens.color.err : tokens.color.dim} name="trash" size={18} width={1.7} />}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  btn: {
    backgroundColor: tokens.color.field,
    borderRadius: 18,
    paddingVertical: 8,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    maxWidth: '100%',
  },
  small: { paddingVertical: 4, paddingHorizontal: 12 },
  hot: { backgroundColor: tokens.color.hover2 },
  active: { backgroundColor: tokens.color.accent, transform: [{ scale: motion.pressScale }] },
  disabled: { opacity: 0.75 },
  off: { opacity: 0.4 },
  text: { fontSize: 14, lineHeight: 18.375, textAlign: 'center' },
  textSmall: { fontSize: 13, lineHeight: 17.0625 },
  hidden: { opacity: 0 },
  center: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  section: { backgroundColor: tokens.color.panel, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 14 },
  heading: {
    marginBottom: 8,
    fontSize: 13,
    lineHeight: 17.0625,
    fontWeight: '600',
    color: tokens.color.accentL,
    letterSpacing: 0.26,
  },
  foldHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  foldTitle: { fontSize: 13, lineHeight: 17.0625, fontWeight: '600', color: tokens.color.dim, letterSpacing: 0.26 },
  foldOpen: { transform: [{ rotate: '180deg' }] },
  foldBody: { marginTop: 8 },
  none: { color: tokens.color.dim, fontSize: 14, lineHeight: 18.375, paddingVertical: 4 },
  bar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: tokens.color.drop, borderRadius: 8, paddingVertical: 1, paddingHorizontal: 7, flexShrink: 0 },
  chipText: { fontSize: 11, lineHeight: 14.4375, color: tokens.color.accentL },
  iconBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  iconFocus: { backgroundColor: tokens.color.hover, outlineWidth: 2, outlineStyle: 'solid', outlineColor: tokens.color.accent, outlineOffset: 1 },
  remove: { marginLeft: 'auto', width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
})
