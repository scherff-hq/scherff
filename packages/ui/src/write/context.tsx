import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { useSession } from '../session'
import { createComposerControl } from './composer-control'
import type { ComposerControl, ComposerSnapshot } from './composer-control'
import { createUploadControl } from './upload-control'
import type { UploadControl, UploadSnapshot } from './upload-control'

interface Write {
  composer: ComposerControl
  upload: UploadControl
}

const WriteContext = createContext<Write | undefined>(undefined)

export function WriteProvider({ tag, children }: { tag: string; children: ReactNode }): React.JSX.Element {
  const { state, api, toast, storage, outbox } = useSession()
  const write = useMemo<Write>(() => {
    const composer = createComposerControl({ state, api, toast, storage, outbox, tag })
    return { composer, upload: createUploadControl({ api, toast, state, tag, composer }) }
  }, [state, api, toast, storage, outbox, tag])
  useEffect(
    () => () => {
      write.upload.dispose()
      write.composer.dispose()
    },
    [write],
  )
  return <WriteContext.Provider value={write}>{children}</WriteContext.Provider>
}

function useWrite(): Write {
  const write = useContext(WriteContext)
  if (write === undefined) throw new Error('write controls need a WriteProvider')
  return write
}

export function useComposerControl(): ComposerControl {
  return useWrite().composer
}

export function useUploadControl(): UploadControl {
  return useWrite().upload
}

export function useComposer(): ComposerSnapshot {
  const { composer } = useWrite()
  return useSyncExternalStore(composer.subscribe, composer.snapshot)
}

export function useUploads(): UploadSnapshot {
  const { upload } = useWrite()
  return useSyncExternalStore(upload.subscribe, upload.snapshot)
}
