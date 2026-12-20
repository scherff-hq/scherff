import { useEffect, useState, useSyncExternalStore } from 'react'
import { StyleSheet, Text } from 'react-native'
import { ui } from '@scherff/client'
import { useHost } from '../host'
import type { VoiceRecorder } from '../host'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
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
  const mine = (state.kind === 'recording' || state.kind === 'working') && state.conversationId === tag
  const recording = state.kind === 'recording' && mine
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
        label={recording ? ui('voice.stop') : state.kind === 'working' && mine ? ui('voice.working') : ui('voice.record')}
        onPress={() => {
          control.press(tag)
        }}
        busy={state.kind === 'working' && mine}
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

const styles = StyleSheet.create({
  auto: { fontFamily: tokens.font.family, fontSize: 15, fontWeight: '700' },
})
