import type { UiHost } from '../host'

export function hostCache<T = string>(): (host: UiHost) => Map<string, T> {
  const known = new WeakMap<UiHost, Map<string, T>>()
  return (host) => {
    let found = known.get(host)
    if (found === undefined) {
      found = new Map()
      known.set(host, found)
    }
    return found
  }
}
