import { AppState } from 'react-native'

export const idleSeconds = (): number => 0

export function watchPresence(changed: () => void): () => void {
  const subscription = AppState.addEventListener('change', changed)
  return () => {
    subscription.remove()
  }
}
