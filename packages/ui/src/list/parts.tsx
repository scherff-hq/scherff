import { StyleSheet, View } from 'react-native'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { BADGE_CAP, growing } from './touch'

export function badgeText(count: number): string {
  return count > BADGE_CAP ? `${String(BADGE_CAP)}+` : String(count)
}

export function Badge({
  count,
  mute,
  small,
  selected,
  rail,
}: {
  count: number
  mute: boolean
  small: boolean
  selected: boolean
  rail: boolean
}): React.JSX.Element {
  const background = selected ? tokens.color.onAccent : mute ? tokens.color.badgeMute : tokens.color.accent
  const color = selected ? tokens.color.accent : tokens.color.onAccent
  const size = rail ? 18 : small ? 20 : 22
  return (
    <View
      testID="badge"
      style={[
        styles.badge,
        { minWidth: size, ...growing(size), borderRadius: size / 2, backgroundColor: background },
        rail && { position: 'absolute', top: 0, right: 0, paddingHorizontal: 5, borderWidth: 2, borderColor: tokens.color.panel, boxSizing: 'content-box' },
      ]}
    >
      <Txt style={{ color, fontSize: small || rail ? 12 : 14, lineHeight: size, fontWeight: '500', textAlign: 'center', includeFontPadding: false }}>
        {badgeText(count)}
      </Txt>
    </View>
  )
}

export function Pinmark({ color, testID = 'pinmark', name = 'pin' }: { color: string; testID?: string; name?: 'pin' | 'mute' }): React.JSX.Element {
  return (
    <View testID={testID}>
      <Icon name={name} size={14} color={color} />
    </View>
  )
}

export function Chev({ collapsed, turned }: { collapsed: boolean; turned: boolean }): React.JSX.Element {
  const base = { transform: [{ rotate: collapsed ? '-90deg' : '0deg' }] }
  if (!turned) {
    return (
      <View testID="chev" style={base}>
        <Icon name="chev" size={20} color={tokens.color.dim} />
      </View>
    )
  }
  return (
    <Animate name={collapsed ? 'chevronClose' : 'chevronOpen'} testID="chev" style={base}>
      <Icon name="chev" size={20} color={tokens.color.dim} />
    </Animate>
  )
}

const styles = StyleSheet.create({
  badge: { paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
})
