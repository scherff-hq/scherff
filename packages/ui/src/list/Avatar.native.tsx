import { View } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { avatarColors } from './avatarColors'
import { AvatarDot, avatarFrame, initialsStyle } from './avatarParts'
import type { AvatarProps } from './Avatar'

export function Avatar({ avatar, initials, size, closed, dot, dotBorder }: AvatarProps): React.JSX.Element {
  const [from, to] = avatarColors(avatar)
  return (
    <View testID="avatar" style={avatarFrame(size, closed)}>
      <Svg height={size} width={size} style={{ position: 'absolute' }}>
        <Defs>
          <LinearGradient id={`av-${avatar}`} x1="0" x2="0" y1="0" y2="1">
            <Stop offset="0" stopColor={from} />
            <Stop offset="1" stopColor={to} />
          </LinearGradient>
        </Defs>
        <Rect fill={`url(#av-${avatar})`} height={size} rx={size / 2} width={size} />
      </Svg>
      <Txt
        style={{
          ...initialsStyle,
          textShadowColor: tokens.shadow.textShadow,
          textShadowOffset: { width: 0, height: 1 },
          textShadowRadius: 1,
        }}
      >
        {initials}
      </Txt>
      {dot ? <AvatarDot border={dotBorder} /> : null}
    </View>
  )
}
