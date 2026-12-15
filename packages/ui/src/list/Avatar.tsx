import { View } from 'react-native'
import type { TextStyle } from 'react-native'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { avatarColors } from './avatarColors'
import { AvatarDot, avatarFrame, initialsStyle } from './avatarParts'

export interface AvatarProps {
  avatar: string
  initials: string
  size: number
  closed: boolean
  dot: boolean
  dotBorder: string
}

export function Avatar({ avatar, initials, size, closed, dot, dotBorder }: AvatarProps): React.JSX.Element {
  const [from, to] = avatarColors(avatar)
  return (
    <View testID="avatar" style={{ ...avatarFrame(size, closed), borderRadius: size / 2, backgroundImage: `linear-gradient(${from}, ${to})` }}>
      <Txt style={{ ...initialsStyle, ...({ textShadow: `0 1px 1px ${tokens.shadow.textShadow}` } as TextStyle) }}>{initials}</Txt>
      {dot ? <AvatarDot border={dotBorder} /> : null}
    </View>
  )
}
