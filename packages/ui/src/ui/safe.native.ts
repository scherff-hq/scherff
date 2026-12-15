import { useContext } from 'react'
import { SafeAreaInsetsContext } from 'react-native-safe-area-context'

export function useSafeBottom(): number {
  return useContext(SafeAreaInsetsContext)?.bottom ?? 0
}

export interface Insets {
  top: number
  left: number
  right: number
  bottom: number
}

export function useSafeInsets(): Insets {
  return useContext(SafeAreaInsetsContext) ?? { top: 0, left: 0, right: 0, bottom: 0 }
}
