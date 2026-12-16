import { useWindowDimensions } from 'react-native'
import type { TextInputKeyPressEvent } from 'react-native'
import { FIELD_MIN_HEIGHT } from './grow'
import type { Growing } from './input'

export interface KeyDecision {
  key: string
  shiftKey: boolean
}

export function enterProps(): { onKeyPress?: (event: TextInputKeyPressEvent) => void } {
  return {}
}

export function useGrow(): void {
  return undefined
}

export function usePaste(): void {
  return undefined
}

export function useInputLimit(): number | string {
  return useWindowDimensions().height * 0.4
}

export function useFieldGrowth(): Growing {
  return { fieldStyle: { minHeight: FIELD_MIN_HEIGHT, includeFontPadding: false } }
}
