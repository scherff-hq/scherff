import type { StyleProp, ViewStyle } from 'react-native'
import { RoundButton } from '../list/RoundButton'
import type { IconProps } from '../ui/Icon'

const ICON_REST = 'rgba(255, 255, 255, 0.85)'
const ICON_HOT = '#ffffff'
const HOVER_BACKGROUND = 'rgba(255, 255, 255, 0.14)'

interface IconButtonProps {
  testID: string
  label: string
  name: IconProps['name']
  onPress: () => void
  style?: StyleProp<ViewStyle>
}

export function IconButton({ testID, label, name, onPress, style }: IconButtonProps): React.JSX.Element {
  return (
    <RoundButton testID={testID} label={label} name={name} onPress={onPress} rest={ICON_REST} hot={ICON_HOT} hoverBackground={HOVER_BACKGROUND} style={style} />
  )
}
