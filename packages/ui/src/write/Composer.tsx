import { useCallback, useEffect, useRef } from 'react'
import type { ComponentRef, RefObject } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'
import type { ViewStyle } from 'react-native'
import { ui } from '@scherff/client'
import { useHost } from '../host'
import { useLayout } from '../layout'
import { fade, slopFor } from '../list/touch'
import { floating } from '../shell/floating'
import { Spinner, useLate } from '../shell/Loader'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { bottomOffset } from '../ui/bottomOffset'
import { data } from '../ui/data'
import { Icon } from '../ui/Icon'
import { useKeyboard } from '../ui/keyboard'
import { useSafeBottom, useSafeInsets } from '../ui/safe'
import type { Insets } from '../ui/safe'
import type { ComposerControl } from './composer-control'
import { CommandList } from './CommandList'
import { ContextBar } from './ContextBar'
import { useComposer, useComposerControl, useUploadControl } from './context'
import { useFieldSize } from './field-size'
import { enterProps, useGrow, usePaste } from './input'
import { pickedOf } from './upload-control'

function RoundButton({
  testID,
  label,
  onPress,
  background,
  busy = false,
  children,
}: {
  testID: string
  label: string
  onPress: () => void
  background?: string
  busy?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const late = useLate(busy)
  return (
    <Pressable
      testID={testID}
      role="button"
      accessibilityLabel={label}
      aria-label={label}
      accessibilityState={{ disabled: busy, busy }}
      disabled={busy}
      onPress={onPress}
      hitSlop={slopFor(40)}
      style={({ pressed }) => [
        styles.round,
        fade('transform', motion.transitions.control[0]?.duration ?? 0, motion.easeCss),
        background === undefined ? null : { backgroundColor: background },
        pressed && { transform: [{ scale: motion.pressScale }] },
        busy && styles.busy,
      ]}
    >
      <View style={late ? styles.hidden : undefined}>{children}</View>
      {busy ? <Spinner color={tokens.color.text} style={styles.center} /> : null}
    </Pressable>
  )
}

function frameOf(wide: boolean, safe: string | number, sides: Insets): ViewStyle {
  return wide
    ? { ...floating.wide.composer, width: floating.wide.width, maxWidth: floating.wide.maxWidth, alignSelf: 'center' }
    : { paddingTop: 8, paddingLeft: 10 + sides.left, paddingRight: 10 + sides.right, paddingBottom: bottomOffset(8, safe), borderTopWidth: 1 }
}

function useFocusable(control: ComposerControl, platform: string, ref: RefObject<ComponentRef<typeof TextInput> | null>): void {
  useEffect(() => {
    control.attach(() => {
      ref.current?.focus()
    })
    if (platform !== 'android' && platform !== 'ios') ref.current?.focus()
    return () => {
      control.attach(undefined)
    }
  }, [control, platform, ref])
}

export function Composer({ tag }: { tag: string }): React.JSX.Element {
  const snap = useComposer()
  const control = useComposerControl()
  const upload = useUploadControl()
  const host = useHost()
  const wide = useLayout().mode === 'wide'
  const inset = useSafeBottom()
  const sides = useSafeInsets()
  const safe = useKeyboard().open && typeof inset === 'number' ? 0 : inset
  const size = useFieldSize()
  const ref = useRef<ComponentRef<typeof TextInput>>(null)
  useFocusable(control, host.platform, ref)
  useGrow(ref, snap.text)
  const files = useCallback(
    (list: File[]) => {
      upload.open(list.map(pickedOf))
    },
    [upload],
  )
  usePaste(ref, files)
  const attach = useCallback(() => {
    void host.pickFiles({ multiple: true }).then((picked) => {
      upload.open(picked)
    })
  }, [host, upload])
  const frame = frameOf(wide, safe, sides)
  return (
    <View testID="composer" {...data({ tag })} style={[styles.compose, frame]}>
      <ContextBar />
      <CommandList />
      <View testID="composer-row" style={[styles.row, wide ? floating.wide.composerRow : styles.rowNarrow]}>
        <RoundButton testID="composer-attach" label={ui('chat.attach')} onPress={attach}>
          <Icon color={tokens.color.dim} name="attach" size={20} />
        </RoundButton>
        <TextInput
          ref={ref}
          testID="composer-input"
          multiline
          {...({ autoComplete: 'off', ...size.props } as object)}
          value={snap.text}
          onChangeText={control.change}
          onContentSizeChange={size.onContentSizeChange}
          onBlur={control.closeMenu}
          placeholder={ui('chat.input')}
          placeholderTextColor={tokens.color.dim}
          accessibilityLabel={ui('chat.input')}
          underlineColorAndroid="transparent"
          {...enterProps(control.key, control.submit)}
          style={[styles.input, wide ? floating.wide.composerField : styles.fieldNarrow, wide && styles.fieldWide, size.style]}
        />
        <RoundButton testID="composer-send" label={ui('chat.send')} onPress={control.submit} background={tokens.color.accent} busy={snap.busy}>
          <Icon color={tokens.color.onAccent} name="send" size={20} width={1.7} />
        </RoundButton>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  compose: { position: 'relative', backgroundColor: tokens.color.panel, borderTopColor: tokens.color.line },
  row: { flexDirection: 'row', gap: 4 },
  rowNarrow: { alignItems: 'flex-end' },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  busy: { opacity: 0.75 },
  hidden: { opacity: 0 },
  center: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  input: {
    flex: 1,
    minWidth: 0,
    color: tokens.color.text,
    fontFamily: tokens.font.family,
    fontSize: tokens.font.size,
    lineHeight: tokens.font.size * 1.35,
    borderWidth: 0,
    outlineWidth: 0,
    outlineStyle: 'none',
    resize: 'none',
    textAlignVertical: 'top',
  } as never,
  fieldNarrow: { paddingVertical: 9, paddingHorizontal: 16, borderRadius: 20, backgroundColor: tokens.color.field },
  fieldWide: { backgroundColor: 'transparent' },
})
