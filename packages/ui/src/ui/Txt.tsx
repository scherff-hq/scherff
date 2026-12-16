import { Text } from 'react-native'
import type { TextProps } from 'react-native'
import { tokens } from '../theme/tokens'

export function Txt({ style, ...rest }: TextProps): React.JSX.Element {
  return (
    <Text
      {...rest}
      style={[
        { color: tokens.color.text, fontFamily: tokens.font.family, fontSize: tokens.font.size, lineHeight: tokens.font.size * tokens.font.lineHeight },
        style,
      ]}
    />
  )
}
