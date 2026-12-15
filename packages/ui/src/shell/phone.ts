export const PHONE_QUERY = '(pointer: coarse) and (max-width: 760px)'

export function isPhone(): boolean {
  return window.matchMedia(PHONE_QUERY).matches
}

export function navigateTo(url: string): void {
  window.location.assign(url)
}
