import type { ViewStyle } from 'react-native'
import type { Insets } from './safe'

export function sidePadding(safe: Insets): ViewStyle {
  return { paddingLeft: safe.left, paddingRight: safe.right }
}

export function framePadding(safe: Insets): ViewStyle {
  return { paddingTop: safe.top, paddingLeft: safe.left, paddingRight: safe.right }
}
