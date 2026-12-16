import { ui } from '@scherff/client'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'

interface DownProps {
  count: number
  onPress: () => void
  right: number
}

export function DownButton({ count, onPress, right }: DownProps) {
  return (
    <Pressable testID="down" accessibilityLabel={ui('chat.down')} accessibilityRole="button" onPress={onPress} style={[styles.button, { right }]}>
      <Icon color={tokens.color.dim} name="chev" size={20} />
      {count > 0 ? (
        <View testID="down-count" style={styles.badge}>
          <Text style={styles.count}>{String(count)}</Text>
        </View>
      ) : null}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: {
    position: 'absolute',
    bottom: 20,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: tokens.color.panel,
    boxShadow: `0 2px 8px ${tokens.shadow.shadowStrong}`,
    zIndex: 3,
  },
  badge: {
    position: 'absolute',
    top: -6,
    right: -2,
    minWidth: 20,
    paddingHorizontal: 5,
    borderRadius: 10,
    backgroundColor: tokens.color.accent,
    alignItems: 'center',
  },
  count: { color: tokens.color.onAccent, fontFamily: tokens.font.family, fontWeight: '600', fontSize: 12, lineHeight: 20 },
})
