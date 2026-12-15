import { useEffect } from 'react'
import { AppState } from 'react-native'

export function useForeground(markRead: () => void): void {
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') markRead()
    })
    return () => {
      subscription.remove()
    }
  }, [markRead])
}
