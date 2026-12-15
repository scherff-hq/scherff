import { afterEach, describe, expect, test } from 'bun:test'
import type { Folder } from '@scherff/client/schemas'
import { createFolders } from '../src/server/prefs/folders'
import { liveOnly } from '@scherff/client'
import { createPlacements } from '../src/server/prefs/placements'
import { createPrefs } from '../src/server/prefs/prefs'
import { cleanRigs, rig, ulid } from '@scherff/sdk/testing'

afterEach(cleanRigs)

function idOf(folder: Folder | undefined): string {
  if (folder === undefined) throw new Error('folder missing')
  return folder.id
}

function folder(id: string, parentId: string | null, extra: Partial<Folder> = {}): Folder {
  return { id, name: id, parentId, ...extra }
}

const tree = [folder('a', null), folder('b', 'a', { hidden: true }), folder('c', 'b'), folder('x', null)]

function prefsOf(liveOnlyAll: boolean, folders: Record<string, boolean> = {}) {
  return { liveOnly: liveOnlyAll, liveOnlyFolders: folders, pinned: [] }
}

describe('liveOnly rules', () => {
  test('global setting applies to a folder without any explicit setting', () => {
    expect(liveOnly(prefsOf(true), 'c', tree)).toBe(true)
    expect(liveOnly(prefsOf(false), 'c', tree)).toBe(false)
  })

  test('a conversation outside every folder follows the global setting', () => {
    expect(liveOnly(prefsOf(true), null, tree)).toBe(true)
    expect(liveOnly(prefsOf(false), null, tree)).toBe(false)
  })

  test('a folder set to live only filters while global shows all', () => {
    expect(liveOnly(prefsOf(false, { x: true }), 'x', tree)).toBe(true)
    expect(liveOnly(prefsOf(false, { x: true }), 'a', tree)).toBe(false)
  })

  test('a folder set to show all under global live only shows its ended conversations', () => {
    const prefs = prefsOf(true, { a: false })
    expect(liveOnly(prefs, 'a', tree)).toBe(false)
    expect(liveOnly(prefs, 'x', tree)).toBe(true)
    expect(liveOnly(prefs, null, tree)).toBe(true)
  })

  test('descendants inherit an ancestor setting, through hidden subfolders too', () => {
    const prefs = prefsOf(true, { a: false })
    expect(liveOnly(prefs, 'b', tree)).toBe(false)
    expect(liveOnly(prefs, 'c', tree)).toBe(false)
    expect(liveOnly(prefsOf(false, { b: true }), 'c', tree)).toBe(true)
  })

  test('a nearer folder setting beats an ancestor setting in both directions', () => {
    expect(liveOnly(prefsOf(false, { a: false, c: true }), 'c', tree)).toBe(true)
    expect(liveOnly(prefsOf(true, { a: true, c: false }), 'c', tree)).toBe(false)
    expect(liveOnly(prefsOf(true, { a: false, b: true }), 'c', tree)).toBe(true)
    expect(liveOnly(prefsOf(true, { a: false, b: true }), 'a', tree)).toBe(false)
  })

  test('a folder without a key inherits and does not stop at the first ancestor without one', () => {
    expect(liveOnly(prefsOf(false, { a: true }), 'c', tree)).toBe(true)
    expect(liveOnly(prefsOf(true, { x: false }), 'c', tree)).toBe(true)
  })

  test('an unknown folder follows the global setting and a parent cycle terminates', () => {
    expect(liveOnly(prefsOf(true, { gone: false }), 'gone', tree)).toBe(true)
    const loop = [folder('p', 'q'), folder('q', 'p')]
    expect(liveOnly(prefsOf(true), 'p', loop)).toBe(true)
    expect(liveOnly(prefsOf(false, { q: true }), 'p', loop)).toBe(true)
  })
})

describe('folders', () => {
  test('create, list and update keep the stored fields', async () => {
    const kv = rig().ctx.kv
    const folders = createFolders(kv, createPlacements(kv))
    const made = await folders.create('Work', null)
    expect(made).toMatchObject({ name: 'Work', parentId: null })
    const result = await folders.update(made?.id ?? '', { name: 'Home', muted: true, hidden: true })
    expect(result).toMatchObject({ ok: true, folder: { name: 'Home', muted: true, hidden: true } })
    expect((await folders.list()).map((f) => [f.name, f.muted, f.hidden])).toEqual([['Home', true, true]])
    await folders.update(made?.id ?? '', { hidden: false })
    expect((await folders.list())[0]).toMatchObject({ muted: true, hidden: false })
  })

  test('folders list in creation order', async () => {
    const kv = rig().ctx.kv
    const folders = createFolders(kv, createPlacements(kv))
    for (const name of ['one', 'two', 'three']) await folders.create(name, null)
    expect((await folders.list()).map((f) => f.name)).toEqual(['one', 'two', 'three'])
  })

  test('a folder under an unknown parent is refused', async () => {
    const kv = rig().ctx.kv
    const folders = createFolders(kv, createPlacements(kv))
    expect(await folders.create('x', 'nope')).toBeUndefined()
  })

  test('cycles and self parents are refused', async () => {
    const kv = rig().ctx.kv
    const folders = createFolders(kv, createPlacements(kv))
    const a = await folders.create('A', null)
    const b = await folders.create('B', a?.id ?? '')
    expect(await folders.update(a?.id ?? '', { parentId: b?.id ?? '' })).toEqual({ ok: false, code: 'cycle' })
    expect(await folders.update(a?.id ?? '', { parentId: a?.id ?? '' })).toEqual({ ok: false, code: 'cycle' })
  })

  test('unknown folders and parents are refused and a valid move works', async () => {
    const kv = rig().ctx.kv
    const folders = createFolders(kv, createPlacements(kv))
    const a = await folders.create('A', null)
    const b = await folders.create('B', a?.id ?? '')
    expect(await folders.update('nope', { name: 'x' })).toEqual({ ok: false, code: 'missing' })
    expect(await folders.update(a?.id ?? '', { parentId: 'nope' })).toEqual({ ok: false, code: 'missing' })
    expect(await folders.update(b?.id ?? '', { parentId: null })).toMatchObject({ ok: true })
    expect((await folders.list()).map((f) => f.parentId)).toEqual([null, null])
  })

  test('remove moves children and placements to the parent', async () => {
    const kv = rig().ctx.kv
    const placements = createPlacements(kv)
    const folders = createFolders(kv, placements)
    const a = idOf(await folders.create('a', null))
    const b = idOf(await folders.create('b', a))
    const c = idOf(await folders.create('c', b))
    await placements.place(ulid(9), b, 0)
    await folders.remove(b)
    expect((await folders.list()).map((f) => f.id)).toEqual([a, c])
    expect((await folders.list()).find((f) => f.id === c)?.parentId).toBe(a)
    expect(await placements.all()).toEqual([{ conversationId: ulid(9), folderId: a, order: 0 }])
  })

  test('removing a top level folder ungroups its conversations', async () => {
    const kv = rig().ctx.kv
    const placements = createPlacements(kv)
    const folders = createFolders(kv, placements)
    const a = await folders.create('a', null)
    await placements.place(ulid(9), a?.id ?? '', 0)
    expect(await folders.remove(a?.id ?? '')).toBe(true)
    expect(await folders.remove(a?.id ?? '')).toBe(false)
    expect(await placements.all()).toEqual([])
  })
})

describe('placements', () => {
  test('place replaces an earlier placement and none is keyed by a name', async () => {
    const rigged = rig()
    const placements = createPlacements(rigged.ctx.kv)
    await placements.place(ulid(1), 'f1', 0)
    await placements.place(ulid(1), 'f2', 3)
    expect(await placements.all()).toEqual([{ conversationId: ulid(1), folderId: 'f2', order: 3 }])
    for (const key of rigged.store.keys()) expect(key).not.toContain('name:')
    await placements.clear(ulid(1))
    expect(await placements.all()).toEqual([])
  })

  test('top is one before the lowest order in the folder', async () => {
    const placements = createPlacements(rig().ctx.kv)
    expect(await placements.top('f')).toBe(0)
    await placements.place(ulid(1), 'f', 4)
    await placements.place(ulid(2), 'f', 2)
    await placements.place(ulid(3), 'g', -9)
    expect(await placements.top('f')).toBe(1)
  })
})

describe('prefs', () => {
  test('defaults, merge per field and persistence across instances', async () => {
    const rigged = rig()
    const first = createPrefs(rigged.ctx.kv)
    expect(await first.get()).toEqual({ liveOnly: false, liveOnlyFolders: {}, pinned: [] })
    await first.set({ liveOnly: true, pinned: [ulid(1)], locale: 'tr', sidebarWidth: 300 })
    await first.set({ liveOnlyFolders: { a: false, b: true } })
    await first.set({ liveOnlyFolders: { b: null, c: true } })
    const again = createPrefs(rigged.ctx.kv)
    expect(await again.get()).toEqual({
      liveOnly: true,
      liveOnlyFolders: { a: false, c: true },
      pinned: [ulid(1)],
      locale: 'tr',
      sidebarWidth: 300,
    })
  })

  test('forget drops a folder key', async () => {
    const prefs = createPrefs(rig().ctx.kv)
    await prefs.set({ liveOnlyFolders: { a: true, b: false } })
    await prefs.forget('a')
    expect((await prefs.get()).liveOnlyFolders).toEqual({ b: false })
  })

  test('a stored value that fails validation falls back to defaults', async () => {
    const rigged = rig()
    rigged.store.set('prefs', { liveOnly: 'yes' })
    expect(await createPrefs(rigged.ctx.kv).get()).toEqual({ liveOnly: false, liveOnlyFolders: {}, pinned: [] })
  })
})
