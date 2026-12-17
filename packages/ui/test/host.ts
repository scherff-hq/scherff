import type { UiHost } from '../src/host'
import { TerminalView } from '../src/terminal/TerminalView'

export function fakeHost(over: Partial<UiHost> = {}): UiHost {
  const data = new Map<string, string>()
  return {
    platform: 'web',
    storage: {
      get: (key) => Promise.resolve(data.get(key) ?? null),
      set: (key, value) => Promise.resolve(void data.set(key, value)),
      remove: (key) => Promise.resolve(void data.delete(key)),
      keys: () => Promise.resolve([...data.keys()]),
    },
    openUrl: () => undefined,
    pickFiles: () => Promise.resolve([]),
    copy: () => Promise.resolve(),
    fileUrl: (fileId) => Promise.resolve(`http://127.0.0.1/api/files/${fileId}`),
    posterUrl: (fileId) => Promise.resolve(`http://127.0.0.1/api/files/${fileId}/poster`),
    download: () => Promise.resolve(),
    TerminalView,
    hub: { origin: 'http://127.0.0.1', auth: 'cookie' },
    ...over,
  }
}
