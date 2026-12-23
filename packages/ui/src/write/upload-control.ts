import { notice, ui } from '@scherff/client'
import type { Shown } from '@scherff/client'
import { SEND_FILES_MAX } from '@scherff/sdk/browser'
import type { PickedFile } from '../host'
import type { Session } from '../session'
import type { ComposerControl } from './composer-control'

export interface SendItem {
  id: number
  file: PickedFile
  image: boolean
}

export interface UploadSnapshot {
  dialog: { items: SendItem[]; caption: string } | undefined
  left: number
}

export interface UploadControl {
  snapshot: () => UploadSnapshot
  subscribe: (listener: () => void) => () => void
  open: (files: PickedFile[]) => void
  remove: (id: number) => void
  caption: (text: string) => void
  confirm: () => void
  send: (files: PickedFile[], caption: string) => void
  close: (restore: boolean) => void
  dispose: () => void
}

type Deps = Pick<Session, 'api' | 'toast' | 'state'> & { tag: string; composer: ComposerControl }

function isImage(file: PickedFile): boolean {
  return file.type.startsWith('image/')
}

function fileOf(picked: PickedFile): File {
  if (picked.file !== undefined && typeof File !== 'undefined') {
    return picked.file instanceof File ? picked.file : new File([picked.file], picked.name, { type: picked.type })
  }
  return { uri: picked.uri, name: picked.name, type: picked.type, size: picked.size } as unknown as File
}

function named(file: PickedFile, reason: Shown): Shown {
  return ui('upload.file_failed', { name: file.name, reason })
}

function release(item: SendItem): void {
  if (item.file.file === undefined || !item.file.uri.startsWith('blob:') || typeof URL === 'undefined') return
  URL.revokeObjectURL(item.file.uri)
}

interface Core {
  deps: Deps
  listeners: Set<() => void>
  dialog: { items: SendItem[]; caption: string } | undefined
  left: number
  counter: number
  cached: UploadSnapshot | undefined
}

function emit(core: Core): void {
  core.cached = undefined
  for (const listener of [...core.listeners]) listener()
}

function finished(core: Core): void {
  core.left -= 1
  emit(core)
}

function close(core: Core, restore: boolean): void {
  const current = core.dialog
  if (current === undefined) return
  core.dialog = undefined
  for (const item of current.items) release(item)
  if (restore) core.deps.composer.give(current.caption)
  emit(core)
}

async function stageAll(core: Core, files: PickedFile[]): Promise<string[]> {
  const { api, toast, state } = core.deps
  const staged: string[] = []
  for (const [index, file] of files.entries()) {
    if (index > 0) finished(core)
    try {
      const result = await api.stage(fileOf(file))
      if (result.ok) staged.push(result.file.fileId)
      else toast(named(file, notice(state.locale, result.code, result.params)))
    } catch {
      toast(named(file, ui('upload.failed')))
    }
  }
  return staged
}

async function send(core: Core, files: PickedFile[], caption: string): Promise<void> {
  const { api, toast, state, tag, composer } = core.deps
  core.left += files.length
  emit(core)
  const staged = await stageAll(core, files)
  let sent = false
  for (let from = 0; from < staged.length; from += SEND_FILES_MAX) {
    const fileIds = staged.slice(from, from + SEND_FILES_MAX)
    try {
      const result = await api.intent({ type: 'sendFiles', conversationId: tag, fileIds, ...(from > 0 || caption === '' ? {} : { caption }) })
      if (result.ok) sent = true
      else toast(notice(state.locale, result.code, result.params))
    } catch {
      toast(ui('upload.failed'))
    }
  }
  finished(core)
  if (!sent) composer.give(caption)
}

function open(core: Core, files: PickedFile[]): void {
  if (files.length === 0) return
  const added = files.map((file) => ({ id: (core.counter += 1), file, image: isImage(file) }))
  const current = core.dialog
  core.dialog = current === undefined ? { items: added, caption: core.deps.composer.take() } : { ...current, items: [...current.items, ...added] }
  emit(core)
}

function remove(core: Core, id: number): void {
  const current = core.dialog
  if (current === undefined) return
  const gone = current.items.find((item) => item.id === id)
  if (gone !== undefined) release(gone)
  const items = current.items.filter((item) => item.id !== id)
  core.dialog = { ...current, items }
  if (items.length === 0) close(core, true)
  else emit(core)
}

function confirm(core: Core): void {
  const current = core.dialog
  if (current === undefined) return
  const items = current.items
  const caption = current.caption.trim()
  core.dialog = undefined
  for (const item of items) release(item)
  emit(core)
  void send(
    core,
    items.map((item) => item.file),
    caption,
  )
}

export function createUploadControl(deps: Deps): UploadControl {
  const core: Core = { deps, listeners: new Set(), dialog: undefined, left: 0, counter: 0, cached: undefined }
  return {
    snapshot() {
      core.cached ??= { dialog: core.dialog, left: core.left }
      return core.cached
    },
    subscribe(listener) {
      core.listeners.add(listener)
      return () => {
        core.listeners.delete(listener)
      }
    },
    open: (files) => {
      open(core, files)
    },
    remove: (id) => {
      remove(core, id)
    },
    caption(text) {
      if (core.dialog === undefined) return
      core.dialog = { ...core.dialog, caption: text }
      emit(core)
    },
    confirm: () => {
      confirm(core)
    },
    send: (files, caption) => {
      if (files.length > 0) void send(core, files, caption.trim())
    },
    close: (restore) => {
      close(core, restore)
    },
    dispose() {
      close(core, true)
      core.listeners.clear()
    },
  }
}

export function pickedOf(file: File): PickedFile {
  const preview = file.type.startsWith('image/') && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
  return { name: file.name, type: file.type, size: file.size, uri: preview ? URL.createObjectURL(file) : '', file }
}
