import { POPOUT_FEATURES, popoutHref, popoutLabel, popoutTarget } from '../src/terminal/popout'
import { TerminalView } from '../src/terminal/TerminalView'
import { webRecorder } from './recorder.web'
import type { KeyValue, PickedFile, UiHost } from '../src/host'

const PREFIX = 'scherff.ui.'

const storage: KeyValue = {
  get: (key) => Promise.resolve(localStorage.getItem(`${PREFIX}${key}`)),
  set: (key, value) => {
    localStorage.setItem(`${PREFIX}${key}`, value)
    return Promise.resolve()
  },
  remove: (key) => {
    localStorage.removeItem(`${PREFIX}${key}`)
    return Promise.resolve()
  },
  keys: () =>
    Promise.resolve(
      Object.keys(localStorage)
        .filter((key) => key.startsWith(PREFIX))
        .map((key) => key.slice(PREFIX.length)),
    ),
}

function pickFiles({ multiple }: { multiple: boolean }): Promise<PickedFile[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = multiple
    input.addEventListener('change', () => {
      resolve(Array.from(input.files ?? [], (file) => ({ name: file.name, type: file.type, size: file.size, uri: URL.createObjectURL(file), file })))
    })
    input.addEventListener('cancel', () => {
      resolve([])
    })
    input.click()
  })
}

export function hubBase(): string {
  const base = document.querySelector('meta[name="scherff-base"]')?.getAttribute('content')
  return base?.startsWith('/') === true ? base : '/'
}

function hubOrigin(base: string): string {
  return `${location.origin}${base.replace(/\/$/, '')}`
}

export function saveUrl(url: string, name: string): void {
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.rel = 'noopener'
  document.body.append(link)
  link.click()
  link.remove()
}

function popoutPage(): string {
  return `${location.origin}${location.pathname}`
}

export function webHost(base: string = hubBase()): UiHost {
  const popped = popoutTarget(location.search)
  const recorder = webRecorder()
  return {
    platform: 'web',
    storage,
    openUrl: (url) => {
      window.open(url, '_blank', 'noopener,noreferrer')
    },
    pickFiles,
    copy: (text) => navigator.clipboard.writeText(text),
    fileUrl: (fileId) => Promise.resolve(`${hubOrigin(base)}/api/files/${fileId}`),
    posterUrl: (fileId) => Promise.resolve(`${hubOrigin(base)}/api/files/${fileId}/poster`),
    download: async (fileId, name) => {
      const response = await fetch(`${hubOrigin(base)}/api/files/${fileId}`, { credentials: 'include' })
      if (!response.ok) throw new Error(`download ${String(response.status)}`)
      const url = URL.createObjectURL(await response.blob())
      saveUrl(url, name)
      setTimeout(() => {
        URL.revokeObjectURL(url)
      }, 60_000)
    },
    TerminalView,
    ...(recorder === undefined ? {} : { recorder }),
    popOut: (sessionId) => window.open(popoutHref(popoutPage(), sessionId), popoutLabel(sessionId), POPOUT_FEATURES) !== null,
    ...(popped === undefined
      ? {}
      : {
          popout: {
            sessionId: popped,
            close: () => {
              window.close()
            },
          },
        }),
    hub: { origin: hubOrigin(base), auth: 'cookie' },
  }
}
