import { useEffect, useState, useSyncExternalStore } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { ui } from '@scherff/client'
import { useHost } from '../host'
import type { VoiceRecorder } from '../host'
import { useSession } from '../session'
import { Spinner } from '../shell/Loader'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { RoundButton } from './RoundButton'
import { voiceOf } from './voice'

function Voice({ tag, recorder }: { tag: string; recorder: VoiceRecorder }): React.JSX.Element | null {
  const session = useSession()
  const [enabled, setEnabled] = useState(false)
  const control = voiceOf(session, recorder)
  const { state, auto } = useSyncExternalStore(control.subscribe, control.snapshot)
  useEffect(() => {
    let alive = true
    session.api
      .voiceStatus()
      .then((status) => {
        if (alive) setEnabled(status.enabled)
      })
      .catch(() => {
        if (alive) setEnabled(false)
      })
    return () => {
      alive = false
    }
  }, [session.api])
  if (!enabled) return null
  const recording = state.kind === 'recording' && state.conversationId === tag
  return (
    <>
      {recording ? (
        <RoundButton testID="composer-voice-cancel" label={ui('voice.cancel')} onPress={control.cancel}>
          <Icon color={tokens.color.dim} name="close" size={20} />
        </RoundButton>
      ) : null}
      <RoundButton testID="composer-voice-auto" label={ui('voice.auto')} onPress={control.toggleAuto} background={auto ? tokens.color.accent : undefined}>
        <Text style={[styles.auto, { color: auto ? tokens.color.onAccent : tokens.color.dim }]}>A</Text>
      </RoundButton>
      <RoundButton
        testID="composer-voice"
        label={recording ? ui('voice.stop') : ui('voice.record')}
        onPress={() => {
          control.press(tag)
        }}
        background={recording ? tokens.color.accent : undefined}
      >
        <Icon color={recording ? tokens.color.onAccent : tokens.color.dim} name={recording ? 'square' : 'mic'} size={20} />
      </RoundButton>
    </>
  )
}

export function VoiceButtons({ tag }: { tag: string }): React.JSX.Element | null {
  const { recorder } = useHost()
  return recorder === undefined ? null : <Voice tag={tag} recorder={recorder} />
}

const nothing = (): (() => void) => () => undefined

export function useVoiceCancel(tag: string): (() => void) | undefined {
  const session = useSession()
  const { recorder } = useHost()
  const control = recorder === undefined ? undefined : voiceOf(session, recorder)
  const working = useSyncExternalStore(control?.subscribe ?? nothing, () => {
    const state = control?.snapshot().state
    return state?.kind === 'working' && state.conversationId === tag
  })
  return working ? control?.cancel : undefined
}

export function VoiceWorking({ onCancel }: { onCancel: () => void }): React.JSX.Element {
  return (
    <View testID="composer-voice-working" accessibilityLiveRegion="polite" style={styles.working}>
      <Spinner size={18} color={tokens.color.accentL} />
      <Txt numberOfLines={1} style={styles.workingText}>
        {ui('voice.working')}
      </Txt>
      <RoundButton testID="composer-voice-cancel" label={ui('voice.cancel')} onPress={onCancel}>
        <Icon color={tokens.color.dim} name="close" size={20} />
      </RoundButton>
    </View>
  )
}

const styles = StyleSheet.create({
  working: {
    flex: 1,
    minWidth: 0,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingLeft: 16,
    borderRadius: 20,
    backgroundColor: tokens.color.field,
  },
  workingText: { flex: 1, minWidth: 0, color: tokens.color.dim, fontSize: tokens.font.size },
  auto: { fontFamily: tokens.font.family, fontSize: 15, fontWeight: '700' },
})
