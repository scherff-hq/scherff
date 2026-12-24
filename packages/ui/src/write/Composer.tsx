import { useCallback, useEffect, useRef, useState } from 'react'
import type { ComponentRef, RefObject } from 'react'
import { Keyboard, StyleSheet, TextInput, View } from 'react-native'
import type { ViewStyle } from 'react-native'
import { ui } from '@scherff/client'
import { useHost } from '../host'
import { useLayout } from '../layout'
import { useSession } from '../session'
import { floating } from '../shell/floating'
import { tokens } from '../theme/tokens'
import { bottomOffset } from '../ui/bottomOffset'
import { data } from '../ui/data'
import { Icon } from '../ui/Icon'
import { useKeyboard } from '../ui/keyboard'
import { useSafeBottom, useSafeInsets } from '../ui/safe'
import type { Insets } from '../ui/safe'
import type { ComposerControl } from './composer-control'
import { AttachSheet } from './AttachSheet'
import { CommandList } from './CommandList'
import { ContextBar } from './ContextBar'
import { useComposer, useComposerControl, useUploadControl } from './context'
import { useFieldSize } from './field-size'
import { enterProps, useGrow, usePaste } from './input'
import { pickedOf } from './upload-control'
import { RoundButton } from './RoundButton'
import { StopAnswer } from './StopAnswer'
import { useVoiceActivity, VoiceButtons, VoiceRecording, VoiceWorking } from './VoiceButton'

function frameOf(wide: boolean, safe: string | number, sides: Insets): ViewStyle {
  return wide
    ? { ...floating.wide.composer, width: floating.wide.width, maxWidth: floating.wide.maxWidth, alignSelf: 'center' }
    : { paddingTop: 8, paddingLeft: 10 + sides.left, paddingRight: 10 + sides.right, paddingBottom: bottomOffset(8, safe), borderTopWidth: 1 }
}

function useFocusable(control: ComposerControl, platform: string, ref: RefObject<ComponentRef<typeof TextInput> | null>, tag: string): void {
  const { state } = useSession()
  useEffect(() => {
    control.attach(() => {
      ref.current?.focus()
    })
    const free = state.current === undefined || state.current === tag
    if (free && platform !== 'android' && platform !== 'ios') ref.current?.focus()
    return () => {
      control.attach(undefined)
    }
  }, [control, platform, ref, state, tag])
}

function AttachButton(): React.JSX.Element {
  const upload = useUploadControl()
  const host = useHost()
  const [sheet, setSheet] = useState(false)
  const attach = useCallback(() => {
    if (host.gallery !== undefined) {
      Keyboard.dismiss()
      setSheet(true)
      return
    }
    void host.pickFiles({ multiple: true }).then((picked) => {
      upload.open(picked)
    })
  }, [host, upload])
  return (
    <>
      <RoundButton testID="composer-attach" label={ui('chat.attach')} onPress={attach}>
        <Icon color={tokens.color.dim} name="attach" size={20} />
      </RoundButton>
      {sheet && host.gallery !== undefined ? (
        <AttachSheet
          gallery={host.gallery}
          onClose={() => {
            setSheet(false)
          }}
        />
      ) : null}
    </>
  )
}

function SendButton({ recording }: { recording: boolean }): React.JSX.Element {
  const { busy } = useComposer()
  const control = useComposerControl()
  if (recording) return <View testID="composer-send-space" style={styles.sendSpace} />
  return (
    <RoundButton testID="composer-send" label={ui('chat.send')} onPress={control.submit} background={tokens.color.accent} busy={busy}>
      <Icon color={tokens.color.onAccent} name="send" size={20} width={1.7} />
    </RoundButton>
  )
}

export function Composer({ tag }: { tag: string }): React.JSX.Element {
  const snap = useComposer()
  const control = useComposerControl()
  const upload = useUploadControl()
  const { recordingSince, working, cancel } = useVoiceActivity(tag)
  const recording = recordingSince !== undefined
  const host = useHost()
  const wide = useLayout().mode === 'wide'
  const inset = useSafeBottom()
  const sides = useSafeInsets()
  const safe = useKeyboard().open && typeof inset === 'number' ? 0 : inset
  const size = useFieldSize()
  const ref = useRef<ComponentRef<typeof TextInput>>(null)
  useFocusable(control, host.platform, ref, tag)
  useGrow(ref, snap.text)
  const files = useCallback(
    (list: File[]) => {
      upload.open(list.map(pickedOf))
    },
    [upload],
  )
  usePaste(ref, files)
  const frame = frameOf(wide, safe, sides)
  return (
    <View testID="composer" {...data({ tag })} style={[styles.compose, frame]}>
      <ContextBar />
      <CommandList />
      <View testID="composer-row" style={[styles.row, wide ? floating.wide.composerRow : styles.rowNarrow]}>
        <View style={[styles.field, wide ? floating.wide.composerRow : styles.rowNarrow]}>
          {working ? <VoiceWorking onCancel={cancel} /> : <AttachButton />}
          <TextInput
            ref={ref}
            testID="composer-input"
            multiline
            editable={!working}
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
            style={[styles.input, wide ? floating.wide.composerField : styles.fieldNarrow, wide && styles.fieldWide, size.style, working && styles.gone]}
          />
          {recording ? <VoiceRecording since={recordingSince} onCancel={cancel} /> : null}
        </View>
        <StopAnswer tag={tag} />
        {working ? null : (
          <>
            <VoiceButtons tag={tag} />
            <SendButton recording={recording} />
          </>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  compose: { position: 'relative', backgroundColor: tokens.color.panel, borderTopColor: tokens.color.line },
  row: { flexDirection: 'row', gap: 4 },
  field: { flex: 1, minWidth: 0, flexDirection: 'row', gap: 4 },
  sendSpace: { width: 40 },
  rowNarrow: { alignItems: 'flex-end' },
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
  gone: { display: 'none' },
})
