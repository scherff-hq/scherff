import { useMemo } from 'react'
import { PanResponder, View } from 'react-native'
import { ui } from '@scherff/client'
import { tokens } from '../theme/tokens'
import { useLayout } from '../layout'
import { SIDE_LEFT } from './sidebar'
import type { Sidebar } from './sidebar'

const HANDLE_OPACITY = 0.6
const MOVE_SLOP = 4

export function Resizer({ sidebar }: { sidebar: Sidebar }): React.JSX.Element {
  const { width } = useLayout()
  const { begin, move, end, release } = sidebar
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          begin(SIDE_LEFT)
        },
        onPanResponderMove: (event) => {
          move(event.nativeEvent.pageX, width)
        },
        onPanResponderRelease: (event, gesture) => {
          release(Math.abs(gesture.dx) + Math.abs(gesture.dy) > MOVE_SLOP, event.nativeEvent.timestamp)
        },
        onPanResponderTerminate: () => {
          end()
        },
      }),
    [begin, move, end, release, width],
  )
  return (
    <View
      accessibilityLabel={ui('list.resize')}
      role="separator"
      style={{ position: 'absolute', top: 0, right: -4, width: 8, height: '100%', zIndex: 5 }}
      testID="resizer"
      {...responder.panHandlers}
    >
      <View
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: 3,
          width: 2,
          backgroundColor: tokens.color.accent,
          opacity: sidebar.resizing ? HANDLE_OPACITY : 0,
        }}
      />
    </View>
  )
}
