import { randomBytes } from 'node:crypto'
import type { AdapterKv } from '@scherff/sdk'
import type { Folder } from '@scherff/client/schemas'
import { folderSchema } from '@scherff/client/schemas'
import type { Placements } from './placements'

const PREFIX = 'folder:'

export interface FolderPatch {
  name?: string | undefined
  parentId?: string | null | undefined
  muted?: boolean | undefined
  hidden?: boolean | undefined
  order?: number | undefined
}

export type FolderResult = { ok: true; folder: Folder } | { ok: false; code: 'missing' | 'cycle' }

export interface Folders {
  list(): Promise<Folder[]>
  create(name: string, parentId: string | null, chainRoot?: string): Promise<Folder | undefined>
  update(id: string, patch: FolderPatch): Promise<FolderResult>
  updateMany(changes: { id: string; patch: FolderPatch }[]): Promise<{ ok: true } | { ok: false; code: 'missing' | 'cycle' }>
  remove(id: string): Promise<boolean>
}

let counter = 0

const newId = (): string => {
  counter = (counter + 1) % 1_679_616
  return `${Date.now().toString(36).padStart(9, '0')}${counter.toString(36).padStart(4, '0')}${randomBytes(3).toString('hex')}`
}

function createsCycle(all: Folder[], id: string, parentId: string): boolean {
  const parents = new Map(all.map((folder) => [folder.id, folder.parentId]))
  const seen = new Set<string>()
  for (let cursor: string | null | undefined = parentId; cursor !== null && cursor !== undefined && !seen.has(cursor); cursor = parents.get(cursor)) {
    if (cursor === id) return true
    seen.add(cursor)
  }
  return false
}

function revise(all: Folder[], id: string, patch: FolderPatch): FolderResult {
  const current = all.find((folder) => folder.id === id)
  if (current === undefined) return { ok: false, code: 'missing' }
  if (patch.parentId !== undefined && patch.parentId !== null) {
    if (!all.some((folder) => folder.id === patch.parentId)) return { ok: false, code: 'missing' }
    if (createsCycle(all, id, patch.parentId)) return { ok: false, code: 'cycle' }
  }
  const changes = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))
  return { ok: true, folder: { ...current, ...changes } }
}

export function createFolders(kv: AdapterKv, placements: Placements): Folders {
  async function list(): Promise<Folder[]> {
    const found: Folder[] = []
    for (const entry of await kv.list(PREFIX)) {
      const folder = folderSchema.safeParse(entry.value)
      if (folder.success) found.push(folder.data)
    }
    return found.sort((a, b) => a.id.localeCompare(b.id))
  }

  const save = (folder: Folder): Promise<void> => kv.put(`${PREFIX}${folder.id}`, folder)

  return {
    list,
    async create(name, parentId, chainRoot) {
      if (parentId !== null && !(await list()).some((folder) => folder.id === parentId)) return undefined
      const orders = (await list()).filter((item) => item.parentId === parentId).flatMap((item) => (item.order === undefined ? [] : [item.order]))
      const order = orders.length === 0 ? 0 : Math.max(...orders) + 1
      const folder: Folder = { id: newId(), name, parentId, order, ...(chainRoot === undefined ? {} : { chainRoot }) }
      await save(folder)
      return folder
    },
    async update(id, patch) {
      const result = revise(await list(), id, patch)
      if (result.ok) await save(result.folder)
      return result
    },
    async updateMany(changes) {
      let all = await list()
      const revised: Folder[] = []
      for (const { id, patch } of changes) {
        const result = revise(all, id, patch)
        if (!result.ok) return result
        all = all.map((folder) => (folder.id === id ? result.folder : folder))
        revised.push(result.folder)
      }
      for (const folder of revised) await save(folder)
      return { ok: true }
    },
    async remove(id) {
      const all = await list()
      const current = all.find((folder) => folder.id === id)
      if (current === undefined) return false
      for (const child of all.filter((folder) => folder.parentId === id)) await save({ ...child, parentId: current.parentId })
      await placements.move(id, current.parentId)
      await kv.delete(`${PREFIX}${id}`)
      return true
    },
  }
}
