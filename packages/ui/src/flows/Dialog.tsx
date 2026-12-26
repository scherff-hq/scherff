import { createContext, useContext, useEffect, useRef } from 'react'
import type { ComponentRef, ReactNode, Ref } from 'react'
import { Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import type { StyleProp, TextInputKeyPressEvent, TextInputProps, ViewStyle } from 'react-native'
import { KeyboardFrame } from '../chat/KeyboardFrame'
import { Spinner, useLate } from '../shell/Loader'
import { fade, growing, hoveredOf } from '../list/touch'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'
import { Txt } from '../ui/Txt'
import { useBack } from '../ui/useBack'
import { useSafeInsets } from '../ui/safe'

export const SHEET_MAX = 760

interface Focusable {
  focus?: () => void
}

interface KeyLike {
  key: string
  target: unknown
  isComposing?: boolean
  nativeEvent?: { isComposing?: boolean }
  preventDefault: () => void
  stopPropagation: () => void
}

export function onButton(target: unknown): boolean {
  const node = target as { closest?: (selector: string) => unknown } | null
  return node?.closest?.('[role=button]') != null
}

type KeyHandler = (event: KeyLike) => void

const KeysContext = createContext<KeyHandler | undefined>(undefined)

function keyHandler(close: () => void, enter: ((target: unknown) => boolean) | undefined): KeyHandler {
  return (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
    }
    if (event.key !== 'Enter' || enter === undefined) return
    if (event.isComposing === true || event.nativeEvent?.isComposing === true) return
    if (enter(event.target)) event.preventDefault()
  }
}

function backdropProps(close: () => void): object {
  if (Platform.OS !== 'web') return { onPress: close }
  return { onMouseDown: close }
}

export interface DialogProps {
  testID: string
  title: string
  onClose: () => void
  onEnter?: (target: unknown) => boolean
  focusLayer?: boolean
  width?: number
  sheet?: boolean
  foot: ReactNode
  children: ReactNode
}

export function Dialog({ testID, title, onClose, onEnter, focusLayer = false, width = 420, sheet = false, foot, children }: DialogProps): React.JSX.Element {
  const layer = useRef<ComponentRef<typeof View>>(null)
  useBack(true, onClose)
  const insets = useSafeInsets()
  const keys = Platform.OS === 'web' ? keyHandler(onClose, onEnter) : undefined
  const keyProps: object = keys === undefined ? {} : { onKeyDown: keys }
  useEffect(() => {
    if (focusLayer) (layer.current as unknown as Focusable | null)?.focus?.()
  }, [focusLayer])
  return (
    <KeysContext.Provider value={keys}>
      <Animate name="dialogFade" testID={`${testID}-layer`} style={styles.layer}>
        <KeyboardFrame>
          <View
            ref={layer}
            testID={testID}
            role="dialog"
            tabIndex={-1}
            {...keyProps}
            style={[
              styles.fill,
              sheet
                ? styles.fillSheet
                : { paddingTop: 16 + insets.top, paddingBottom: 16 + insets.bottom, paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right },
              sheet && { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right },
            ]}
          >
            <Pressable testID={`${testID}-backdrop`} aria-hidden {...backdropProps(onClose)} style={styles.backdrop} />
            {sheet ? null : <View style={styles.above} />}
            <Animate name="sendBoxPop" testID={`${testID}-box`} style={[styles.boxWrap, { maxWidth: width }, sheet && styles.boxSheet]}>
              <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
                <Txt role="heading" aria-level={2} testID={`${testID}-title`} style={styles.title}>
                  {title}
                </Txt>
                {children}
              </ScrollView>
              <View testID={`${testID}-foot`} style={[styles.foot, sheet && { paddingBottom: 12 + insets.bottom }]}>
                {foot}
              </View>
            </Animate>
          </View>
        </KeyboardFrame>
      </Animate>
    </KeysContext.Provider>
  )
}

export interface FootButtonProps {
  testID: string
  label: string
  onPress: () => void
  primary?: boolean
  disabled?: boolean
  busy?: boolean
  hidden?: boolean
}

export function FootButton({
  testID,
  label,
  onPress,
  primary = false,
  disabled = false,
  busy = false,
  hidden = false,
}: FootButtonProps): React.JSX.Element | null {
  const late = useLate(busy)
  if (hidden) return null
  const off = disabled || busy
  return (
    <Pressable
      testID={testID}
      role="button"
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={(state) => [
        styles.button,
        fade('background-color', motion.fast, 'ease'),
        primary ? styles.primary : hoveredOf(state) && !off && styles.cancelHot,
        disabled && styles.dim,
        busy && styles.busy,
      ]}
    >
      <Txt style={[styles.buttonText, { color: primary ? tokens.color.onAccent : tokens.color.accentL }, busy && late && styles.hiddenText]}>{label}</Txt>
      {busy ? <Spinner color={tokens.color.text} style={styles.spin} /> : null}
    </Pressable>
  )
}

export interface FieldProps extends TextInputProps {
  testID: string
  style?: StyleProp<ViewStyle>
  ref?: Ref<ComponentRef<typeof TextInput>>
}

interface PressLike {
  key?: string
  target: unknown
  isComposing?: boolean
  nativeEvent: { key: string; isComposing?: boolean }
  preventDefault: () => void
  stopPropagation: () => void
  isDefaultPrevented?: () => boolean
}

export function Field({ style, onKeyPress, ...rest }: FieldProps): React.JSX.Element {
  const keys = useContext(KeysContext)
  const press = (raw: TextInputKeyPressEvent): void => {
    onKeyPress?.(raw)
    const event = raw as unknown as PressLike
    if (keys === undefined || event.isDefaultPrevented?.() === true) return
    keys({
      key: event.key ?? event.nativeEvent.key,
      target: event.target,
      isComposing: event.isComposing === true || event.nativeEvent.isComposing === true,
      preventDefault: () => {
        event.preventDefault()
      },
      stopPropagation: () => {
        event.stopPropagation()
      },
    })
  }
  return (
    <TextInput
      autoCorrect={false}
      autoComplete="off"
      placeholderTextColor={tokens.color.dim}
      {...rest}
      onKeyPress={press}
      style={[styles.field, style] as never}
    />
  )
}

export function Label({ children }: { children: string }): React.JSX.Element {
  return <Txt style={styles.label}>{children}</Txt>
}

const lineOf = (size: number): number => size * tokens.font.lineHeight

const styles = StyleSheet.create({
  layer: {
    position: Platform.OS === 'web' ? ('fixed' as never) : 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 60,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  fill: { flex: 1, alignItems: 'center', padding: 16, outlineWidth: 0 },
  fillSheet: { justifyContent: 'flex-end', padding: 0 },
  above: { flexBasis: '10%', flexGrow: 0, flexShrink: 0 },
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  boxWrap: {
    width: '100%',
    maxHeight: '100%',
    flexShrink: 1,
    borderRadius: 14,
    backgroundColor: tokens.color.panel,
    boxShadow: '0 8px 32px rgba(0, 0, 0, 0.5)',
    overflow: 'hidden',
  },
  boxSheet: { maxWidth: '100%', borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { padding: 16, gap: 12 },
  title: { fontSize: 18, lineHeight: lineOf(18), fontWeight: '600' },
  foot: {
    flexShrink: 0,
    paddingVertical: 12,
    paddingHorizontal: 16,
    backgroundColor: tokens.color.panel,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  button: { paddingVertical: 9, paddingHorizontal: 18, borderRadius: 10, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  primary: { backgroundColor: tokens.color.accent },
  cancelHot: { backgroundColor: tokens.color.hover },
  dim: { opacity: 0.5 },
  busy: { opacity: 0.75 },
  buttonText: { fontSize: 14, lineHeight: lineOf(14), fontWeight: '600', textTransform: 'uppercase' },
  hiddenText: { opacity: 0 },
  spin: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  field: {
    width: '100%',
    borderWidth: 0,
    outlineWidth: 0,
    outlineStyle: 'none',
    ...growing(36),
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: tokens.color.field,
    color: tokens.color.text,
    fontFamily: tokens.font.family,
    fontSize: tokens.font.size,
    lineHeight: lineOf(tokens.font.size),
  } as never,
  label: { color: tokens.color.dim, fontSize: 13, lineHeight: lineOf(13), textTransform: 'uppercase', letterSpacing: 0.4 },
})
