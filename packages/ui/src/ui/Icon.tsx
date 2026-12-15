import { ICONS } from '@scherff/client'
import type { IconName } from '@scherff/client'

export interface IconProps {
  name: IconName
  size: number
  color: string
  width?: number
  testID?: string
}

export function Icon({ name, size, color, width = 2, testID }: IconProps): React.JSX.Element {
  return (
    <svg data-testid={testID} aria-hidden="true" fill="none" height={size} viewBox="0 0 24 24" width={size} style={{ flex: 'none' }}>
      <path d={ICONS[name]} stroke={color} strokeLinecap="round" strokeLinejoin="round" strokeWidth={width} />
    </svg>
  )
}
