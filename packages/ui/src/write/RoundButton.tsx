import { Pressable, StyleSheet, View } from 'react-native'
import { fade, slopFor } from '../list/touch'
import { Spinner, useLate } from '../shell/Loader'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'

export function RoundButton({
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
  background?: string | undefined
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

const styles = StyleSheet.create({
  round: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  busy: { opacity: 0.75 },
  hidden: { opacity: 0 },
  center: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
})
