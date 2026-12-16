import Svg, { Circle, Path } from 'react-native-svg'
import { tokens } from '../theme/tokens'

export function Glass(): React.JSX.Element {
  return (
    <Svg fill="none" height={20} viewBox="0 0 24 24" width={20}>
      <Circle cx={10.5} cy={10.5} r={6.5} stroke={tokens.color.dim} strokeLinecap="round" strokeWidth={1.8} />
      <Path d="M15.5 15.5 21 21" stroke={tokens.color.dim} strokeLinecap="round" strokeWidth={1.8} />
    </Svg>
  )
}
