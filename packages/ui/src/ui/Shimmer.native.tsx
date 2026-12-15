import { View } from 'react-native'
import type { ViewStyle } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { tokens } from '../theme/tokens'
import { Animate } from './Animate'

export function Shimmer(): React.JSX.Element {
  return (
    <View style={[fill, { pointerEvents: 'none' }]}>
      <Animate name="skeletonSweep" style={fill}>
        <Svg height="100%" width="100%">
          <Defs>
            <LinearGradient id="shimmer" x1="0" x2="1" y1="0" y2="0">
              <Stop offset="0" stopColor={tokens.color.shimmer} stopOpacity="0" />
              <Stop offset="0.5" stopColor={tokens.color.shimmer} stopOpacity="1" />
              <Stop offset="1" stopColor={tokens.color.shimmer} stopOpacity="0" />
            </LinearGradient>
          </Defs>
          <Rect fill="url(#shimmer)" height="100%" width="100%" />
        </Svg>
      </Animate>
    </View>
  )
}

const fill: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }
