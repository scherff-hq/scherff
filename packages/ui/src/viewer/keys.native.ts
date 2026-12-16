import { useEffect } from 'react'
import { BackHandler } from 'react-native'

export function useViewerKeys(onClose: () => void): void {
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose()
      return true
    })
    return () => {
      subscription.remove()
    }
  }, [onClose])
}
