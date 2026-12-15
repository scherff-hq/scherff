import { View } from 'react-native'
import type { ViewStyle } from 'react-native'
import { tokens } from '../theme/tokens'
import { Animate } from './Animate'

const SWEEP = `linear-gradient(90deg, transparent, ${tokens.color.shimmer}, transparent)`

export function Shimmer(): React.JSX.Element {
  return (
    <View style={[fill, { pointerEvents: 'none' }]}>
      <Animate name="skeletonSweep" style={[fill, { backgroundImage: SWEEP }]} />
    </View>
  )
}

const fill: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }
