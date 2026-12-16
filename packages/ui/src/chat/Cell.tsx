import { useContext, useEffect } from 'react'
import { View } from 'react-native'
import type { ComponentProps } from 'react'
import type { FlatListProps } from 'react-native'
import { FramesContext } from './frames'
import type { Row } from './rows'

type CellProps = ComponentProps<NonNullable<FlatListProps<Row>['CellRendererComponent']>>

export function Cell({ cellKey, children, onLayout, onFocusCapture, style }: CellProps) {
  const frames = useContext(FramesContext)
  useEffect(
    () => () => {
      frames.delete(cellKey)
    },
    [frames, cellKey],
  )
  return (
    <View
      onFocusCapture={onFocusCapture}
      onLayout={(event) => {
        const { y, height } = event.nativeEvent.layout
        frames.set(cellKey, { y, height })
        onLayout?.(event)
      }}
      style={style}
    >
      {children}
    </View>
  )
}
