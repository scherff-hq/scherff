import { Linking } from 'react-native'

export function isPhone(): boolean {
  return true
}

export function navigateTo(url: string): void {
  void Linking.openURL(url)
}
