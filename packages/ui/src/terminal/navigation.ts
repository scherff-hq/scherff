export type Navigation = 'stay' | 'external' | 'block'

export function pageNavigation(url: string): Navigation {
  if (url === 'about:blank' || url.startsWith('data:')) return 'stay'
  return /^https?:/i.test(url) ? 'external' : 'block'
}
