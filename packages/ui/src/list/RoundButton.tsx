import { Pressable, StyleSheet } from 'react-native'
import type { StyleProp, ViewStyle } from 'react-native'
import { Tip } from '../chat/Tip'
import { motion } from '../theme/motion'
import { Icon } from '../ui/Icon'
import type { IconProps } from '../ui/Icon'
import { fade, hoveredOf, slopFor } from './touch'

export interface RoundButtonProps {
  testID: string
  label: string
  name: IconProps['name']
  onPress: () => void
  rest: string
  hot: string
  hoverBackground: string
  slop?: number
  style?: StyleProp<ViewStyle>
}

export function RoundButton({ testID, label, name, onPress, rest, hot, hoverBackground, slop, style }: RoundButtonProps): React.JSX.Element {
  return (
    <Tip text={label}>
      <Pressable
        testID={testID}
        role="button"
        accessibilityLabel={label}
        aria-label={label}
        onPress={onPress}
        hitSlop={slop === undefined ? undefined : slopFor(slop)}
        style={(state) => [
          styles.icon,
          fade('background-color', motion.transitions.control[0]?.duration ?? 0, 'ease'),
          style,
          hoveredOf(state) && { backgroundColor: hoverBackground },
        ]}
      >
        {(state) => <Icon color={hoveredOf(state) ? hot : rest} name={name} size={24} width={1.7} />}
      </Pressable>
    </Tip>
  )
}

const styles = StyleSheet.create({
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
})
