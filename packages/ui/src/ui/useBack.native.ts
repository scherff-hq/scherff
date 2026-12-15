import { useEffect, useEffectEvent } from 'react'
import { BackHandler } from 'react-native'

export function useBack(active: boolean, onBack: () => void): void {
  const back = useEffectEvent(onBack)
  useEffect(() => {
    if (!active) return undefined
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      back()
      return true
    })
    return () => {
      subscription.remove()
    }
  }, [active])
}
