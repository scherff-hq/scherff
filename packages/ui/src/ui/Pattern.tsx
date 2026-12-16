import { View } from 'react-native'
import type { ViewStyle } from 'react-native'
import { patternUri } from '../assets/pattern'
import { tokens } from '../theme/tokens'

export const patternStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  backgroundColor: tokens.color.bg,
  backgroundImage: `url("${patternUri}")`,
} as ViewStyle

export function Pattern(): React.JSX.Element {
  return <View style={[patternStyle, { pointerEvents: 'none' }]} testID="pattern" />
}
