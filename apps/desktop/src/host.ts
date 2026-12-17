import type { SocketFactory } from '@scherff/client'
import type { KeyValue, UiHost } from '@scherff/ui'
import { saveUrl, webHost } from '@scherff/ui/host-web'
import type { Credentials } from './credentials'
import { uiStorage } from './credentials'
import type { Fetcher } from './fetch'

export interface DesktopHostInput {
  store: KeyValue
  credentials: Credentials
  openUrl: (url: string) => void
  socketFactory: SocketFactory
  fetcher: Fetcher
  checkForUpdates: () => Promise<'ready' | 'current'>
  popOut: (sessionId: string) => void
  closeWindow: () => void
}

export function desktopHost(input: DesktopHostInput): UiHost {
  const fileUrl = async (fileId: string): Promise<string> => {
    const response = await input.fetcher(`${input.credentials.origin}/api/files/${fileId}`, { headers: { authorization: `Bearer ${input.credentials.token}` } })
    if (!response.ok) throw new Error(`file ${String(response.status)}`)
    return URL.createObjectURL(await response.blob())
  }
  const posterUrl = async (fileId: string): Promise<string> => {
    const response = await input.fetcher(`${input.credentials.origin}/api/files/${fileId}/poster`, {
      headers: { authorization: `Bearer ${input.credentials.token}` },
    })
    if (!response.ok) throw new Error(`poster ${String(response.status)}`)
    return URL.createObjectURL(await response.blob())
  }
  const web = webHost('/')
  return {
    ...web,
    popOut: (sessionId) => {
      input.popOut(sessionId)
      return true
    },
    ...(web.popout === undefined ? {} : { popout: { sessionId: web.popout.sessionId, close: input.closeWindow } }),
    platform: 'desktop',
    storage: uiStorage(input.store),
    openUrl: input.openUrl,
    hub: { origin: input.credentials.origin, auth: { bearer: input.credentials.token } },
    socketFactory: input.socketFactory,
    fileUrl,
    posterUrl,
    checkForUpdates: input.checkForUpdates,
    download: async (fileId, name) => {
      const url = await fileUrl(fileId)
      saveUrl(url, name)
      setTimeout(() => {
        URL.revokeObjectURL(url)
      }, 60_000)
    },
  }
}
