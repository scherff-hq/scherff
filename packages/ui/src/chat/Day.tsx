import { memo, useEffect, useState, useSyncExternalStore } from 'react'
import { Animated, StyleSheet, Text, View } from 'react-native'
import { tokens } from '../theme/tokens'
import { DAY_FADE_MS, DAY_MARGIN_BOTTOM, DAY_MARGIN_TOP, PIN_TOP } from './constants'
import type { Pin } from './day-pin'

interface DayProps {
  rowKey: string
  label: string
  pin: Pin
}

export const Day = memo(function Day({ rowKey, label, pin }: DayProps) {
  const pinned = useSyncExternalStore(pin.subscribe, () => pin.get()?.key === rowKey && pin.reading())
  return (
    <View testID="day" style={[styles.wrap, pinned && styles.hidden]}>
      <Text style={styles.day}>{label}</Text>
    </View>
  )
})

export function PinnedDay({ pin }: { pin: Pin }) {
  const current = useSyncExternalStore(pin.subscribe, pin.get)
  const reading = useSyncExternalStore(pin.subscribe, pin.reading)
  const [opacity] = useState(() => new Animated.Value(0))
  const [label, setLabel] = useState('')
  if (current !== undefined && current.label !== label) setLabel(current.label)
  const shown = current !== undefined && reading
  useEffect(() => {
    Animated.timing(opacity, { toValue: shown ? 1 : 0, duration: DAY_FADE_MS, useNativeDriver: false }).start()
    return () => {
      opacity.stopAnimation()
    }
  }, [shown, opacity])
  return (
    <Animated.View style={[styles.overlay, { opacity }]} testID="pinned-day" aria-hidden={!shown}>
      <Text style={styles.day}>{label}</Text>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', marginTop: DAY_MARGIN_TOP, marginBottom: DAY_MARGIN_BOTTOM },
  hidden: { opacity: 0 },
  overlay: { position: 'absolute', pointerEvents: 'none', top: PIN_TOP, left: 0, right: 0, alignItems: 'center', zIndex: 2 },
  day: {
    paddingVertical: 2,
    paddingHorizontal: 12,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: tokens.color.day,
    color: tokens.color.glassText,
    fontFamily: tokens.font.family,
    fontWeight: '500',
    fontSize: 14,
    lineHeight: 19,
  },
})
