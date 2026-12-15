import { ICONS } from '@scherff/client'
import Svg, { Path } from 'react-native-svg'
import type { IconProps } from './Icon'

export function Icon({ name, size, color, width = 2, testID }: IconProps): React.JSX.Element {
  return (
    <Svg fill="none" height={size} {...(testID === undefined ? {} : { testID })} viewBox="0 0 24 24" width={size}>
      <Path d={ICONS[name]} stroke={color} strokeLinecap="round" strokeLinejoin="round" strokeWidth={width} />
    </Svg>
  )
}
