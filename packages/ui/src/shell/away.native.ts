import { AppState } from 'react-native'

export function isAway(): boolean {
  return AppState.currentState !== 'active'
}
