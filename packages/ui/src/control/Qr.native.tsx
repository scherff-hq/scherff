import { View } from 'react-native'
import Svg, { G, Path, Rect } from 'react-native-svg'
import { QUIET_ZONE, qrShape } from './qr-path'

export function Qr({ text, label }: { text: string; label: string }): React.JSX.Element {
  const { path, full } = qrShape(text)
  return (
    <View style={{ width: '100%', maxWidth: 260, aspectRatio: 1, borderRadius: 10, overflow: 'hidden' }}>
      <Svg testID="device-qr" accessibilityLabel={label} role="img" width="100%" height="100%" viewBox={`0 0 ${String(full)} ${String(full)}`}>
        <Rect width={full} height={full} fill="#ffffff" />
        <G transform={[{ translateX: QUIET_ZONE }, { translateY: QUIET_ZONE }]}>
          <Path d={path} fill="#000000" />
        </G>
      </Svg>
    </View>
  )
}
