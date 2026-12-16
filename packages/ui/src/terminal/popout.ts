const POPOUT_PARAM = 'term'
export const POPOUT_LABEL_PREFIX = 'term-'
export const POPOUT_SIZE = { width: 960, height: 640 }
export const POPOUT_FEATURES = `popup,width=${String(POPOUT_SIZE.width)},height=${String(POPOUT_SIZE.height)}`

export function popoutHref(page: string, sessionId: string): string {
  return `${page}?${POPOUT_PARAM}=${encodeURIComponent(sessionId)}`
}

export function popoutTarget(search: string): string | undefined {
  const value = new URLSearchParams(search).get(POPOUT_PARAM)
  return value === null || value === '' ? undefined : value
}

export function popoutLabel(sessionId: string): string {
  return `${POPOUT_LABEL_PREFIX}${sessionId}`
}
