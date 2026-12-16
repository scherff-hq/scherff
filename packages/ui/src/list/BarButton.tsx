import type { IconName } from '@scherff/client'
import type { ComponentRef, ReactNode, RefObject } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Tip } from '../chat/Tip'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { badgeText } from './parts'
import { fade, hoveredOf, slopFor } from './touch'

const HIT_SLOP = 40

export interface BarButtonProps {
  testID: string
  badgeTestID: string
  title: string
  icon: IconName
  active: boolean
  count: number
  onPress: () => void
  buttonRef?: RefObject<ComponentRef<typeof View> | null>
  children?: ReactNode
}

export function BarButton({ testID, badgeTestID, title, icon, active, count, onPress, buttonRef, children }: BarButtonProps): React.JSX.Element {
  return (
    <Tip text={title}>
      <Pressable
        ref={buttonRef}
        testID={testID}
        role="button"
        aria-label={title}
        accessibilityLabel={title}
        aria-pressed={active}
        onPress={onPress}
        hitSlop={slopFor(HIT_SLOP)}
        style={(state) => [
          styles.button,
          hoveredOf(state) && { backgroundColor: tokens.color.hover },
          active && { backgroundColor: tokens.color.accent },
          fade('background-color, color', motion.fast, 'ease'),
        ]}
      >
        {(state) => (
          <>
            <Icon color={active ? tokens.color.onAccent : hoveredOf(state) ? tokens.color.text : tokens.color.dim} name={icon} size={24} width={1.7} />
            {children}
            {count === 0 ? null : (
              <View testID={badgeTestID} style={styles.badge}>
                <Txt style={styles.badgeText}>{badgeText(count)}</Txt>
              </View>
            )}
          </>
        )}
      </Pressable>
    </Tip>
  )
}

const styles = StyleSheet.create({
  button: { position: 'relative', width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  badge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 6,
    borderRadius: 9,
    backgroundColor: tokens.color.accent,
    alignItems: 'center',
    justifyContent: 'center',
    pointerEvents: 'none',
  },
  badgeText: { color: tokens.color.onAccent, fontSize: 12, lineHeight: 18, textAlign: 'center' },
})
