import { StyleSheet } from 'react-native'
import { compact, useLayout } from '../layout'
import { ui } from '@scherff/client'
import { useSafeInsets } from '../ui/safe'
import { IconButton } from './IconButton'

const NARROW_MAX = 760

export function Nav({ side, onPress }: { side: 'prev' | 'next'; onPress: () => void }): React.JSX.Element {
  const edge = compact(useLayout(), NARROW_MAX) ? 8 : 24
  const prev = side === 'prev'
  const safe = useSafeInsets()
  return (
    <IconButton
      testID={prev ? 'viewer-prev' : 'viewer-next'}
      label={ui(prev ? 'viewer.prev' : 'viewer.next')}
      name={prev ? 'left' : 'right'}
      onPress={onPress}
      style={[styles.nav, prev ? { left: edge + safe.left } : { right: edge + safe.right }]}
    />
  )
}

const styles = StyleSheet.create({
  nav: { position: 'absolute', top: '50%', marginTop: -20, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0, 0, 0, 0.35)' },
})
