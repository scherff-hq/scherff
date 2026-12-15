import type { Folder, Prefs } from './schemas'

export function liveOnly(prefs: Pick<Prefs, 'liveOnly' | 'liveOnlyFolders'>, folderId: string | null, folders: Folder[]): boolean {
  const parents = new Map(folders.map((folder) => [folder.id, folder.parentId]))
  const seen = new Set<string>()
  let cursor = folderId
  while (cursor !== null && parents.has(cursor) && !seen.has(cursor)) {
    seen.add(cursor)
    const explicit = prefs.liveOnlyFolders[cursor]
    if (explicit !== undefined) return explicit
    cursor = parents.get(cursor) ?? null
  }
  return prefs.liveOnly
}
