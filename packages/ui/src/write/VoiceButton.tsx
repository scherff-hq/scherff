import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { ui } from '@scherff/client'
import { useHost } from '../host'
import type { VoiceRecorder } from '../host'
import { slopFor } from '../list/touch'
import { useSession } from '../session'
import { Spinner } from '../shell/Loader'
import { tokens } from '../theme/tokens'
import { data } from '../ui/data'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { RoundButton } from './RoundButton'
import { voiceOf } from './voice'
import type { VoiceControl } from './voice-control'

const HOLD_MS = 250

interface ButtonProps {
  tag: string
  control: VoiceControl
  recording: boolean
  auto: boolean
}

function HoldButton({ tag, control, recording, auto }: ButtonProps): React.JSX.Element {
  const held = useRef(false)
  const letGo = () => {
    if (!held.current) return
    held.current = false
    control.release()
  }
  useEffect(
    () => () => {
      if (held.current) control.release()
      held.current = false
    },
    [control],
  )
  return (
    <Pressable
      testID="composer-voice"
      role="button"
      accessibilityLabel={ui('voice.hold')}
      aria-label={ui('voice.hold')}
      hitSlop={slopFor(40)}
      delayLongPress={HOLD_MS}
      onPress={control.toggleAuto}
      onLongPress={() => {
        held.current = true
        control.press(tag)
      }}
      onTouchEnd={letGo}
      onTouchCancel={letGo}
      style={[styles.hold, recording && styles.on]}
    >
      <Icon color={recording ? tokens.color.onAccent : tokens.color.dim} name="mic" size={20} />
      <View testID="composer-voice-badge" {...data({ on: String(auto) })} style={[styles.badge, auto && styles.on]}>
        <Text allowFontScaling={false} style={[styles.badgeText, auto && styles.badgeTextOn]}>
          A
        </Text>
      </View>
    </Pressable>
  )
}

function ClickButtons({ tag, control, recording, auto }: ButtonProps): React.JSX.Element {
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
  const props = { tag, control, recording, auto }
  const { platform } = session.host
  return platform === 'android' || platform === 'ios' ? <HoldButton {...props} /> : <ClickButtons {...props} />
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
  hold: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  on: { backgroundColor: tokens.color.accent },
  badge: {
    position: 'absolute',
    right: 3,
    bottom: 3,
    width: 15,
    height: 15,
    borderRadius: 7.5,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: tokens.color.field,
  },
  badgeText: { fontFamily: tokens.font.family, fontSize: 9, lineHeight: 12, fontWeight: '700', color: tokens.color.dim },
  badgeTextOn: { color: tokens.color.onAccent },
})
