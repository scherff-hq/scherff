import { ui } from '@scherff/client'
import { useCallback, useMemo } from 'react'
import { useHost } from '../host'
import { useSession } from '../session'
import { useTransfers } from './transfers'
import type { FileBlock } from './types'

export type FileAction = 'open' | 'save' | 'share'

export interface FileActions {
  ensure: () => Promise<string | undefined>
  run: (action: FileAction) => Promise<void>
  cancel: () => void
}

export function useFileActions(block: FileBlock): FileActions {
  const { files } = useHost()
  const transfers = useTransfers()
  const { toast } = useSession()
  const { fileId, name, mime } = block
  const ensure = useCallback(async () => {
    try {
      return await transfers.start(fileId, name)
    } catch {
      toast(ui('files.failed'))
      return undefined
    }
  }, [transfers, fileId, name, toast])
  const run = useCallback(
    async (action: FileAction) => {
      const uri = await ensure()
      if (uri === undefined || files === undefined) return
      try {
        await files[action](uri, name, mime)
        if (action === 'save') toast(ui('files.saved'))
      } catch {
        toast(ui('files.failed'))
      }
    },
    [ensure, files, name, mime, toast],
  )
  const cancel = useCallback(() => {
    transfers.cancel(fileId)
  }, [transfers, fileId])
  return useMemo(() => ({ ensure, run, cancel }), [ensure, run, cancel])
}
