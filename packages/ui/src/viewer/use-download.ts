import { ui } from '@scherff/client'
import { useCallback } from 'react'
import { useHost } from '../host'
import { useSession } from '../session'

export function useDownload(): (fileId: string, name: string) => void {
  const host = useHost()
  const { toast } = useSession()
  return useCallback(
    (fileId, name) => {
      host
        .download(fileId, name)
        .then(() => {
          if (host.files !== undefined) toast(ui('files.saved'))
        })
        .catch(() => {
          toast(ui('download.failed'))
        })
    },
    [host, toast],
  )
}
