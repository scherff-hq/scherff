import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { perform, runAction, ui } from '@scherff/client'
import { AskProvider, useConfirm } from '../list/Ask'
import { useSession } from '../session'
import { createComposerControl } from './composer-control'
import type { ComposerControl, ComposerSnapshot } from './composer-control'
import { registerShareTarget } from './shared'
import { createUploadControl } from './upload-control'
import type { UploadControl, UploadSnapshot } from './upload-control'
import { registerComposer } from './voice'
import { joinText } from './voice-control'

interface Write {
  composer: ComposerControl
  upload: UploadControl
  run: (line: string) => Promise<boolean>
}

const WriteContext = createContext<Write | undefined>(undefined)

function Provided({ tag, children }: { tag: string; children: ReactNode }): React.JSX.Element {
  const { state, api, toast, storage, outbox } = useSession()
  const confirm = useConfirm()
  const run = useCallback(
    async (line: string): Promise<boolean> =>
      (await confirm(ui('terminal.run_confirm', { line }), ui('terminal.run_action'))) && (await perform({ api, state, toast }, runAction(tag, line))),
    [confirm, api, state, toast, tag],
  )
  const write = useMemo<Write>(() => {
    const composer = createComposerControl({ state, api, toast, storage, outbox, tag, run })
    return { composer, upload: createUploadControl({ api, toast, state, tag, composer }), run }
  }, [state, api, toast, storage, outbox, tag, run])
  useEffect(() => {
    const unregister = registerComposer(state, tag, write.composer)
    const release = registerShareTarget(state, tag, ({ text, files }) => {
      const { composer, upload } = write
      if (composer.snapshot().kind === 'edit') composer.cancel()
      if (text !== '') composer.change(joinText(composer.snapshot().text, text))
      if (files.length > 0) upload.open(files)
      else composer.focus()
    })
    return () => {
      unregister()
      release()
      write.upload.dispose()
      write.composer.dispose()
    }
  }, [write, state, tag])
  return <WriteContext.Provider value={write}>{children}</WriteContext.Provider>
}

export function WriteProvider({ tag, children }: { tag: string; children: ReactNode }): React.JSX.Element {
  return (
    <AskProvider>
      <Provided tag={tag}>{children}</Provided>
    </AskProvider>
  )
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

export function useRunLine(): (line: string) => Promise<boolean> {
  return useWrite().run
}

export function useComposer(): ComposerSnapshot {
  const { composer } = useWrite()
  return useSyncExternalStore(composer.subscribe, composer.snapshot)
}

export function useUploads(): UploadSnapshot {
  const { upload } = useWrite()
  return useSyncExternalStore(upload.subscribe, upload.snapshot)
}
