import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { countdownText, ui } from '@scherff/client'
import { useHost } from '../host'
import type { VoiceRecorder } from '../host'
import { useLayout } from '../layout'
import { slopFor } from '../list/touch'
import { useSession } from '../session'
import { Spinner } from '../shell/Loader'
import { useNow } from '../shell/useNow'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'
import { data } from '../ui/data'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { RoundButton } from './RoundButton'
import { voiceOf } from './voice'
import type { VoiceControl } from './voice-control'

const HOLD_MS = 250

function useHeld(): boolean {
  const { platform } = useHost()
  return platform === 'android' || platform === 'ios'
}

interface ButtonProps {
  tag: string
  control: VoiceControl
  recording: boolean
  auto: boolean
}

function MicButton({ tag, control, recording, auto }: ButtonProps): React.JSX.Element {
  const held = useHeld()
  const down = useRef(false)
  const letGo = () => {
    if (!down.current) return
    down.current = false
    control.release()
  }
  const label = recording ? ui('voice.stop') : ui('voice.hold')
  return (
    <Pressable
      testID="composer-voice"
      role="button"
      accessibilityLabel={label}
      aria-label={label}
      hitSlop={slopFor(40)}
      delayLongPress={HOLD_MS}
      onPress={() => {
        if (recording) control.press(tag)
        else control.toggleAuto()
      }}
      onLongPress={() => {
        if (recording) return
        down.current = held
        control.press(tag)
      }}
      onTouchEnd={letGo}
      onTouchCancel={letGo}
      style={[styles.mic, recording && styles.on, recording && held && styles.big]}
    >
      <View pointerEvents="none" style={styles.face}>
        <Icon color={recording ? tokens.color.onAccent : tokens.color.dim} name={recording && !held ? 'square' : 'mic'} size={20} />
        <View testID="composer-voice-badge" {...data({ on: String(auto) })} style={[styles.badge, auto && styles.on, recording && styles.hidden]}>
          <Text allowFontScaling={false} style={[styles.badgeText, auto && styles.badgeTextOn]}>
            A
          </Text>
        </View>
      </View>
    </Pressable>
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
  useEffect(
    () => () => {
      control.release()
    },
    [control, tag],
  )
  if (!enabled) return null
  const recording = state.kind === 'recording' && state.conversationId === tag
  return <MicButton tag={tag} control={control} recording={recording} auto={auto} />
}

export function VoiceButtons({ tag }: { tag: string }): React.JSX.Element | null {
  const { recorder } = useHost()
  return recorder === undefined ? null : <Voice tag={tag} recorder={recorder} />
}

const nothing = (): (() => void) => () => undefined

interface VoiceActivity {
  recordingSince: number | undefined
  working: boolean
  cancel: () => void
}

const QUIET: VoiceActivity = { recordingSince: undefined, working: false, cancel: () => undefined }

export function useVoiceActivity(tag: string): VoiceActivity {
  const session = useSession()
  const { recorder } = useHost()
  const control = recorder === undefined ? undefined : voiceOf(session, recorder)
  const state = useSyncExternalStore(control?.subscribe ?? nothing, () => control?.snapshot().state)
  if (control === undefined || state === undefined || !('conversationId' in state) || state.conversationId !== tag) return QUIET
  return { recordingSince: state.kind === 'recording' ? state.startedAt : undefined, working: state.kind === 'working', cancel: control.cancel }
}

export function VoiceRecording({ since, onCancel }: { since: number; onCancel: () => void }): React.JSX.Element {
  const held = useHeld()
  const wide = useLayout().mode === 'wide'
  const time = countdownText((useNow(1000) - since) / 1000)
  const line = ui('voice.recording', { time })
  return (
    <View testID="composer-voice-recording" style={[styles.over, wide && styles.middle]}>
      <View style={[styles.line, held && styles.clear]}>
        <Animate name="statusPulse" style={styles.dotBox}>
          <View style={styles.dot} />
        </Animate>
        <Txt numberOfLines={1} style={styles.recordingText}>
          {held ? `${line} · ${ui('voice.letGo')}` : line}
        </Txt>
        {held ? null : (
          <RoundButton testID="composer-voice-cancel" label={ui('voice.cancel')} onPress={onCancel}>
            <Icon color={tokens.color.dim} name="close" size={20} />
          </RoundButton>
        )}
      </View>
    </View>
  )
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
  over: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    justifyContent: 'flex-end',
    borderRadius: 20,
    backgroundColor: tokens.color.field,
  },
  middle: { justifyContent: 'center' },
  line: { height: 40, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 16 },
  dotBox: { width: 12, height: 12 },
  clear: { paddingRight: 16 },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: tokens.color.err },
  recordingText: { flex: 1, minWidth: 0, color: tokens.color.text, fontSize: tokens.font.size },
  mic: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  on: { backgroundColor: tokens.color.accent },
  face: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  hidden: { opacity: 0 },
  big: { transform: [{ scale: 1.5 }] },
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
