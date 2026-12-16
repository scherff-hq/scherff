import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import type { ViewProps, ViewStyle } from 'react-native'
import { isStill, webAnimation } from './animation'
import type { AnimationName } from './animation'
import { useReducedMotion } from './useReducedMotion'

export interface AnimateProps extends ViewProps {
  name: AnimationName
  still?: boolean
  children?: ReactNode
}

const sheets = new Map<string, ViewStyle>()

function sheetOf(name: AnimationName, reduced: boolean): ViewStyle {
  const key = `${name}:${String(reduced)}`
  let found = sheets.get(key)
  if (found === undefined) {
    found = StyleSheet.create({ motion: webAnimation(name, reduced) }).motion
    sheets.set(key, found)
  }
  return found
}

export function Animate({ name, still = false, style, children, ...rest }: AnimateProps): React.JSX.Element {
  const reduced = useReducedMotion()
  const motionStyle = still || isStill(name, reduced) ? {} : sheetOf(name, reduced)
  return (
    <View {...rest} style={[style, motionStyle]}>
      {children}
    </View>
  )
}
