import { useState } from 'react'
import { Platform } from 'react-native'

function coarse(): boolean {
  if (Platform.OS !== 'web') return true
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches
}

export function useHover(): { on: boolean; always: boolean; props: { onMouseEnter: () => void; onMouseLeave: () => void } } {
  const [on, setOn] = useState(false)
  return {
    on,
    always: coarse(),
    props: {
      onMouseEnter: () => {
        setOn(true)
      },
      onMouseLeave: () => {
        setOn(false)
      },
    },
  }
}
