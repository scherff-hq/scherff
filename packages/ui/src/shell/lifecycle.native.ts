import { AppState } from 'react-native'

export const SOCKET_SILENCE_MS: number | undefined = 75_000

export const RETRY_BOOT = true

export function watchActive(change: (active: boolean) => void): () => void {
  let away = false
  const subscription = AppState.addEventListener('change', (status) => {
    if (status === 'background' && !away) {
      away = true
      change(false)
    } else if (status === 'active' && away) {
      away = false
      change(true)
    }
  })
  return () => {
    subscription.remove()
  }
}
