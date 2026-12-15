import { Platform } from 'react-native'
import type { Insets, PressableStateCallbackType, ViewStyle } from 'react-native'

export const touchSlop: Insets | undefined = Platform.OS === 'web' ? undefined : { top: 10, bottom: 10, left: 6, right: 6 }

export const ROW_MIN = Platform.OS === 'web' ? 0 : 68

export const BADGE_CAP = 99

export function hoveredOf(state: PressableStateCallbackType): boolean {
  return 'hovered' in state && state.hovered === true
}

export function focusedOf(state: PressableStateCallbackType): boolean {
  return 'focused' in state && state.focused === true
}

export function fade(property: string, duration: number, easing: string): ViewStyle {
  return { transitionProperty: property, transitionDuration: `${String(duration)}ms`, transitionTimingFunction: easing } as ViewStyle
}

export function growing(size: number): ViewStyle {
  return Platform.OS === 'web' ? { height: size } : { minHeight: size }
}

const TOUCH_TARGET = 44

export function slopFor(size: number): Insets | undefined {
  if (Platform.OS === 'web') return undefined
  const side = Math.max(0, (TOUCH_TARGET - size) / 2)
  return { top: side, bottom: side, left: side, right: side }
}
