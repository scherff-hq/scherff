import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { Dimensions, Pressable, StyleSheet, View } from 'react-native'
import { onTerm, TERMINAL_KEY_BAR, ui } from '@scherff/client'
import type { IconName, TerminalKey, WebKey } from '@scherff/client'
import { KeyboardFrame } from '../chat/KeyboardFrame'
import type { TerminalChrome, TerminalViewProps } from '../host'
import { useAppState, useSession } from '../session'
import { Spinner } from '../shell/Loader'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'
import { fade, growing } from '../list/touch'
import { Icon } from '../ui/Icon'
import { sidePadding } from '../ui/edges'
import { useKeyboard } from '../ui/keyboard'
import { useCoarsePointer } from '../ui/pointer'
import { useSafeBottom, useSafeInsets } from '../ui/safe'
import { bottomOffset } from '../ui/bottomOffset'
import { data } from '../ui/data'
import { useBack } from '../ui/useBack'
import { Txt } from '../ui/Txt'
import type { ScreenSlot } from './screen'
import { startSession } from './session'
import type { Phase, Session } from './session'
import { TerminalScreen } from './TerminalScreen'

const PHASES: Record<Phase, WebKey> = {
  connecting: 'term.connecting',
  live: 'term.live',
  ended: 'term.ended',
  lost: 'term.lost',
}

const LIVE_GREEN = '#6ec06e'
const KEY_PRESS = { transform: [{ scale: motion.pressScale }] }
const web = (props: Record<string, unknown>): object => props

function KeyButton({ keyDef, onPress }: { keyDef: TerminalKey; onPress: (key: TerminalKey) => void }): React.JSX.Element {
  const label = ui(keyDef.label)
  return (
    <Pressable
      testID={`term-key-${keyDef.id}`}
      role="button"
      accessibilityLabel={label}
      {...web({
        delayPressIn: 0,
        onMouseDown: (event: { preventDefault: () => void }) => {
          event.preventDefault()
        },
      })}
      onPress={() => {
        onPress(keyDef)
      }}
      style={({ pressed }) => [styles.key, fade('transform', motion.transitions.control[0]?.duration ?? 0, motion.easeCss), pressed && KEY_PRESS]}
    >
      <Txt style={styles.keyText}>{label}</Txt>
    </Pressable>
  )
}

function useTerminalSession(sessionId: string, onExit: (() => void) | undefined) {
  const { state, api, toast, schedule } = useSession()
  const [phase, setPhase] = useState<Phase>('connecting')
  const [viewOnly, setViewOnly] = useState(false)
  const slot = useRef<ScreenSlot | undefined>(undefined)
  const session = useRef<Session | undefined>(undefined)
  const abandon = useEffectEvent(() => {
    onExit?.()
  })
  const onSlot = useCallback((next: ScreenSlot | undefined) => {
    slot.current = next
  }, [])
  useEffect(() => {
    const current = slot.current
    if (current === undefined) return undefined
    const started = startSession(
      { state, api, toast, schedule },
      {
        slot: current,
        viewOnly: () => {
          setViewOnly(true)
        },
        phase: setPhase,
        abandon: () => {
          abandon()
        },
      },
      sessionId,
    )
    session.current = started
    const stop = onTerm(state, (event) => {
      started.event(event)
    })
    const refit = Dimensions.addEventListener('change', () => {
      started.refit()
    })
    return () => {
      stop()
      refit.remove()
      started.close()
      session.current = undefined
    }
  }, [state, api, toast, schedule, sessionId])
  const press = useCallback((key: TerminalKey) => {
    session.current?.press(key)
  }, [])
  const refit = useCallback(() => {
    session.current?.refit()
  }, [])
  const focus = useCallback(() => {
    session.current?.focus()
  }, [])
  return { phase, viewOnly, onSlot, press, refit, focus }
}

function HeadButton({ testID, label, name, onPress }: { testID: string; label: string; name: IconName; onPress: () => void }): React.JSX.Element {
  return (
    <Pressable
      testID={testID}
      role="button"
      accessibilityLabel={label}
      aria-label={label}
      onPress={onPress}
      style={[styles.close, fade('background-color', motion.transitions.control[0]?.duration ?? 0, 'ease')]}
    >
      <Icon color={tokens.color.text} name={name} size={20} width={2} />
    </Pressable>
  )
}

function Head({
  title,
  phase,
  viewOnly,
  onExit,
  chrome,
}: {
  title: string
  phase: Phase
  viewOnly: boolean
  onExit: (() => void) | undefined
  chrome: TerminalChrome | undefined
}): React.JSX.Element {
  const safe = useSafeInsets()
  return (
    <View style={[styles.head, { paddingTop: 10 + safe.top }]} testID="term-head">
      <Txt role="heading" aria-level={2} numberOfLines={1} testID="term-title" style={styles.title}>
        {title}
      </Txt>
      {viewOnly ? (
        <View style={styles.viewOnly} testID="term-view-only">
          <Txt style={styles.viewOnlyText}>{ui('term.view_only')}</Txt>
        </View>
      ) : null}
      <View style={[styles.state, phase === 'live' && styles.stateLive]} testID="term-state" aria-live="polite" {...data({ phase })}>
        {phase === 'connecting' ? <Spinner size={10} color={tokens.color.text} style={styles.spin} /> : null}
        <Txt style={[styles.stateText, phase === 'live' && styles.live]}>{ui(PHASES[phase])}</Txt>
      </View>
      {chrome?.onPopOut === undefined ? null : <HeadButton testID="term-popout" label={ui('term.pop_out')} name="popout" onPress={chrome.onPopOut} />}
      {chrome === undefined ? null : (
        <HeadButton
          testID="term-expand"
          label={ui(chrome.expanded ? 'term.collapse' : 'term.expand')}
          name={chrome.expanded ? 'collapse' : 'expand'}
          onPress={chrome.onToggleExpand}
        />
      )}
      <HeadButton
        testID="term-close"
        label={ui('term.close')}
        name="close"
        onPress={() => {
          onExit?.()
        }}
      />
    </View>
  )
}

function KeyBar({ press }: { press: (key: TerminalKey) => void }): React.JSX.Element {
  const inset = useSafeBottom()
  const safeBottom = useKeyboard().open && typeof inset === 'number' ? 0 : inset
  return (
    <View testID="term-keys" role="group" aria-label={ui('term.keys')} style={[styles.keys, { paddingBottom: bottomOffset(8, safeBottom) as never }]}>
      {TERMINAL_KEY_BAR.map((key) => (
        <KeyButton key={key.id} keyDef={key} onPress={press} />
      ))}
    </View>
  )
}

function useTerminalHeld(): React.RefObject<boolean> {
  const held = useRef(false)
  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const track = (event: FocusEvent): void => {
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('.xterm') != null) held.current = true
      else if (target?.closest('[data-testid="term-view"]') == null) held.current = false
    }
    document.addEventListener('focusin', track)
    return () => {
      document.removeEventListener('focusin', track)
    }
  }, [])
  return held
}

export function TerminalView({ sessionId, onExit, chrome }: TerminalViewProps): React.JSX.Element {
  useAppState((current) => current.locale)
  const title = useAppState((current) => current.conversations.get(sessionId)?.title ?? '')
  const { phase, viewOnly, onSlot, press, refit, focus } = useTerminalSession(sessionId, onExit)
  const expanded = chrome?.expanded
  const held = useTerminalHeld()
  const coarse = useCoarsePointer()
  const toggled = useRef(false)
  useEffect(() => {
    const changed = toggled.current
    toggled.current = true
    if (!changed || held.current || !coarse) focus()
  }, [expanded, focus, held, coarse])
  const safe = useSafeInsets()
  useBack(onExit !== undefined, () => {
    onExit?.()
  })
  return (
    <Animate name="terminalRise" testID="term-view" style={[styles.view, sidePadding(safe)]}>
      <KeyboardFrame>
        <Head title={title} phase={phase} viewOnly={viewOnly} onExit={onExit} chrome={chrome} />
        <TerminalScreen onSlot={onSlot} onResize={refit} />
        {viewOnly ? null : <KeyBar press={press} />}
      </KeyboardFrame>
    </Animate>
  )
}

const styles = StyleSheet.create({
  view: { flex: 1, minHeight: 0, backgroundColor: tokens.color.bg },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingBottom: 10,
    paddingHorizontal: 14,
    backgroundColor: tokens.color.panel,
    borderBottomWidth: 1,
    borderBottomColor: tokens.color.line,
  },
  title: { flex: 1, minWidth: 0, fontSize: 16, fontWeight: '700' },
  viewOnly: { flexShrink: 0, paddingVertical: 2, paddingHorizontal: 8, borderRadius: 10, backgroundColor: tokens.color.field, opacity: 0.85 },
  viewOnlyText: { fontSize: 12, lineHeight: 16 },
  state: { flexDirection: 'row', alignItems: 'center', opacity: 0.7 },
  stateLive: { opacity: 1 },
  spin: { marginRight: 6 },
  stateText: { fontSize: 13, lineHeight: 17 },
  live: { color: LIVE_GREEN },
  close: { width: 36, height: 36, borderRadius: 18, backgroundColor: tokens.color.field, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  keys: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingTop: 8, paddingHorizontal: 10, backgroundColor: tokens.color.panel },
  key: {
    flexGrow: 1,
    flexShrink: 0,
    flexBasis: 'auto',
    minWidth: 44,
    ...growing(38),
    borderRadius: 8,
    backgroundColor: tokens.color.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyText: { color: tokens.color.text },
})
