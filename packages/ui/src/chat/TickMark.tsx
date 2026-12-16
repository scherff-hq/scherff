import { ui } from '@scherff/client'
import type { DeliveryTick } from '@scherff/client'
import { StyleSheet, View } from 'react-native'
import { tokens } from '../theme/tokens'
import { data } from '../ui/data'
import { Icon } from '../ui/Icon'

export type Tick = 'sending' | DeliveryTick

const TICK_LABELS = { sending: 'chat.tick_sending', stored: 'chat.tick_stored', delivered: 'chat.tick_delivered', read: 'chat.tick_read' } as const
const TICK_ICONS = { sending: 'clock', stored: 'check', delivered: 'checks', read: 'checks' } as const

const SHORT_LABELS = { stored: 'list.tick_stored', delivered: 'list.tick_delivered', read: 'list.tick_read' } as const

function known(state: string): Tick {
  return state in TICK_LABELS ? (state as Tick) : 'delivered'
}

export function TickMark({ state: given, colors, short }: { state: Tick; colors?: { idle: string; read: string }; short?: boolean }) {
  const state = known(given)
  const size = state === 'sending' ? 13 : 15
  const palette = colors ?? { idle: tokens.color.metaOut, read: tokens.color.readOut }
  const color = state === 'read' ? palette.read : palette.idle
  return (
    <View
      testID="tick"
      {...data({ state })}
      accessibilityLabel={ui(short === true && state !== 'sending' ? SHORT_LABELS[state] : TICK_LABELS[state])}
      accessibilityRole="image"
      accessible
      style={styles.tick}
    >
      <Icon color={color} name={TICK_ICONS[state]} size={size} />
    </View>
  )
}

const styles = StyleSheet.create({
  tick: { width: 15, alignItems: 'center', justifyContent: 'center' },
})
