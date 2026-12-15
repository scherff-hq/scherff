import { useEffect, useState } from 'react'
import { Keyboard } from 'react-native'
import type { KeyboardState } from './keyboard'

export type { KeyboardState } from './keyboard'

export function useKeyboard(): KeyboardState {
  const [top, setTop] = useState<number | undefined>(undefined)
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (event) => {
      setTop(event.endCoordinates.screenY)
    })
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      setTop(undefined)
    })
    return () => {
      shown.remove()
      hidden.remove()
    }
  }, [])
  return { open: top !== undefined, top }
}
