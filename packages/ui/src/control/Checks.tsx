import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { perform, ui } from '@scherff/client'
import type { WebKey } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { Field } from '../flows/Dialog'
import { useConfirm } from '../list/Ask'
import { fade, touchSlop } from '../list/touch'
import { useSession } from '../session'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { Dbtn } from './parts'

type Panel = NonNullable<DashboardState['connections']>[number]
type Checks = NonNullable<Panel['checks']>
type Check = keyof Checks

const LABELS: Record<Check, WebKey> = { auto: 'guard.auto', jev: 'guard.jev', ask: 'guard.ask' }

function Toggle({ check, on, onPress }: { check: Check; on: boolean; onPress: () => void }): React.JSX.Element {
  const knob = motion.transitions.switchKnob[0]
  return (
    <Pressable
      testID="check"
      role="switch"
      aria-checked={on}
      aria-label={ui(LABELS[check])}
      hitSlop={touchSlop}
      {...data({ check, on: String(on) })}
      onPress={onPress}
      style={styles.toggle}
    >
      <Txt style={styles.label}>{ui(LABELS[check])}</Txt>
      <View style={[styles.track, on && styles.trackOn]}>
        <View style={[styles.knob, { transform: [{ translateX: on ? 16 : 0 }] }, fade('transform', knob?.duration ?? 0, knob?.easing ?? 'ease')]} />
      </View>
    </Pressable>
  )
}

function KeyForm({ onSaved }: { onSaved: () => Promise<unknown> }): React.JSX.Element {
  const session = useSession()
  const [key, setKey] = useState('')
  return (
    <View testID="guard-form" style={styles.form}>
      <Field testID="guard-key" aria-label={ui('guard.key')} placeholder={String(ui('guard.key'))} secureTextEntry value={key} onChangeText={setKey} />
      <Dbtn
        small
        testID="guard-save"
        label={ui('guard.save')}
        disabled={key.trim() === ''}
        onPress={async () => {
          if (!(await perform(session, { type: 'guard.save', key: key.trim() }))) return
          setKey('')
          await onSaved()
        }}
      />
      <Txt testID="guard-privacy" style={styles.dim}>
        {ui('guard.privacy')}
      </Txt>
    </View>
  )
}

function aboutKey({ auto, jev, ask }: Checks): WebKey | undefined {
  if (!auto && !jev) return undefined
  if (!ask) return 'guard.about_block'
  if (auto && jev) return 'guard.about_both'
  return auto ? 'guard.about_auto' : 'guard.about_jev'
}

export function ConnectionChecks({ id, checks, keyed }: { id: string; checks: Checks; keyed: boolean }): React.JSX.Element {
  const session = useSession()
  const [asking, setAsking] = useState(false)
  const shown = { ...checks, jev: checks.jev && keyed }
  const set = (check: Check, on: boolean): Promise<unknown> => perform(session, { type: 'connection.setCheck', id, check, on })
  const toggle = (check: Check): React.JSX.Element => (
    <Toggle
      check={check}
      on={shown[check]}
      onPress={() => {
        if (check === 'jev' && !keyed) setAsking((open) => !open)
        else void set(check, !shown[check])
      }}
    />
  )
  const about = aboutKey(shown)
  return (
    <View testID="connection-checks" style={styles.box}>
      <View style={styles.toggles}>
        {toggle('auto')}
        {toggle('jev')}
        {about === undefined ? null : toggle('ask')}
      </View>
      {asking && !keyed ? <KeyForm onSaved={() => set('jev', true)} /> : null}
      {about === undefined ? null : (
        <Txt testID="check-about" style={styles.dim}>
          {ui(about)}
        </Txt>
      )}
    </View>
  )
}

export function JevKey(): React.JSX.Element {
  const session = useSession()
  const confirm = useConfirm()
  return (
    <View testID="guard" style={styles.key}>
      <Txt style={styles.dim}>{ui('guard.key_saved')}</Txt>
      <Dbtn
        small
        danger
        testID="guard-remove"
        label={ui('guard.remove')}
        onPress={async () => {
          if (await confirm(ui('guard.remove_confirm'), ui('guard.remove'))) await perform(session, { type: 'guard.remove' })
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  box: { gap: 6, width: '100%' },
  toggles: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 18, rowGap: 8 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  label: { fontSize: 14 },
  track: { width: 38, height: 22, borderRadius: 11, padding: 3, backgroundColor: tokens.color.field, borderWidth: 0 },
  trackOn: { backgroundColor: tokens.color.accent },
  knob: { width: 16, height: 16, borderRadius: 8, backgroundColor: tokens.color.onAccent },
  form: { gap: 8 },
  key: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, paddingTop: 8 },
  dim: { fontSize: 13, lineHeight: 17.0625, color: tokens.color.dim },
})
