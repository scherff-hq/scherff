import { createContext, useContext } from 'react'
import { useWindowDimensions } from 'react-native'
import { useCoarsePointer } from './ui/pointer'

const NARROW_MAX_WIDTH = 720
const PHONE_MAX_HEIGHT = 500

export interface Layout {
  mode: 'wide' | 'narrow'
  width: number
  height: number
  fontScale: number
  landscape: boolean
  phoneLandscape: boolean
}

export interface LayoutOverride {
  width: number
  fontScale: number
  height?: number
  touch?: boolean
}

export const LayoutOverrideContext = createContext<LayoutOverride | undefined>(undefined)

function layoutOf(width: number, fontScale: number, height: number = Number.POSITIVE_INFINITY, touch = false): Layout {
  const phoneLandscape = touch && height <= PHONE_MAX_HEIGHT && width > height
  return {
    mode: width <= NARROW_MAX_WIDTH || phoneLandscape ? 'narrow' : 'wide',
    width,
    height,
    fontScale,
    landscape: width > height,
    phoneLandscape,
  }
}

export function useLayout(): Layout {
  const forced = useContext(LayoutOverrideContext)
  const window = useWindowDimensions()
  const coarse = useCoarsePointer()
  if (forced === undefined) return layoutOf(window.width, window.fontScale, window.height, coarse)
  return layoutOf(forced.width, forced.fontScale, forced.height ?? window.height, forced.touch ?? coarse)
}

export function compact(layout: Layout, max: number): boolean {
  return layout.mode === 'narrow' || layout.width <= max
}
