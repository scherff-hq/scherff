import { View } from 'react-native'
import type { ViewStyle } from 'react-native'
import { tokens } from '../theme/tokens'

export function avatarFrame(size: number, closed: boolean): ViewStyle {
  return {
    position: 'relative',
    width: size,
    height: size,
    flexGrow: 0,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    filter: closed ? 'saturate(0.3)' : 'none',
  }
}

export const initialsStyle = {
  color: tokens.color.avText,
  fontSize: 18,
  lineHeight: 24,
  fontWeight: '600',
} as const

export function AvatarDot({ border }: { border: string }): React.JSX.Element {
  return (
    <View
      testID="dot"
      style={{
        position: 'absolute',
        right: -1,
        bottom: -1,
        width: 13,
        height: 13,
        borderRadius: 7,
        backgroundColor: tokens.color.live,
        borderWidth: 2,
        borderColor: border,
      }}
    />
  )
}
