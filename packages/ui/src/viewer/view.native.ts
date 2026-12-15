import { useMemo } from 'react'
import { useWindowDimensions } from 'react-native'
import type { Size } from './zoom'

export function useViewSize(): Size {
  const { width, height } = useWindowDimensions()
  return useMemo(() => ({ w: width, h: height }), [width, height])
}
