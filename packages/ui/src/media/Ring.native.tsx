import Svg, { Circle } from 'react-native-svg'
import type { RingProps } from './Ring'

const STROKE = 3

export function Ring({ progress, size, color }: RingProps): React.JSX.Element {
  const radius = (size - STROKE) / 2
  const length = 2 * Math.PI * radius
  const shown = Math.min(1, Math.max(0.08, progress))
  return (
    <Svg testID="file-ring" fill="none" height={size} width={size} style={{ position: 'absolute', top: 0, left: 0 }}>
      <Circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        stroke={color}
        strokeLinecap="round"
        strokeWidth={STROKE}
        strokeDasharray={`${String(length * shown)} ${String(length)}`}
        transform={`rotate(-90 ${String(size / 2)} ${String(size / 2)})`}
      />
    </Svg>
  )
}
