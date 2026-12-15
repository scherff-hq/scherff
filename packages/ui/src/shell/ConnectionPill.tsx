import { StyleSheet, View } from 'react-native'
import type { ViewStyle } from 'react-native'
import { ui } from '@scherff/client'
import { useAppState } from '../session'
import { bottomOffset } from '../ui/bottomOffset'
import { useSafeBottom } from '../ui/safe'
import { GlassPill } from './GlassPill'
import { usePillShown } from './pillDelay'

const BOTTOM = 76

export function ConnectionPill(): React.JSX.Element | null {
  const down = useAppState((state) => state.link !== 'up')
  const shown = usePillShown(down)
  const inset = useSafeBottom()
  if (!shown) return null
  const bottom = bottomOffset(BOTTOM, inset) as ViewStyle['bottom']
  return (
    <View style={[styles.wrap, { bottom, pointerEvents: 'none' }]}>
      <GlassPill testID="conn" text={ui('app.reconnecting')} />
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 30 },
})
