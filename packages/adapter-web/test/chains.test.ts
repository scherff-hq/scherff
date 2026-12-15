import { afterEach, describe, expect, test } from 'bun:test'
import type { Conversation } from '@scherff/sdk'
import { createChains } from '../src/server/prefs/chains'
import { createFolders } from '../src/server/prefs/folders'
import { createPlacements } from '../src/server/prefs/placements'
import { createSerial } from '../src/server/prefs/serial'
import { cleanRigs, conversation, rig, ulid } from '@scherff/sdk/testing'

afterEach(cleanRigs)

function setup(known: Conversation[]) {
  const rigged = rig()
  const placements = createPlacements(rigged.ctx.kv)
  const folders = createFolders(rigged.ctx.kv, placements)
  const lookup = (id: string): Promise<Conversation | undefined> => Promise.resolve(known.find((c) => c.id === id))
  const chains = createChains({ kv: rigged.ctx.kv, folders, placements, lookup, serial: createSerial() })
  return { rigged, placements, folders, chains, known }
}

const folderOf = async (placements: ReturnType<typeof createPlacements>, n: number) =>
  (await placements.all()).find((p) => p.conversationId === ulid(n))?.folderId

describe('rollover chains', () => {
  test('first rollover creates a chain folder named after the chain root and files both conversations', async () => {
    const root = conversation(1, { title: 'Demo' })
    const next = conversation(2, { title: 'Demo 2', rolledFrom: ulid(1) })
    const { chains, folders, placements } = setup([root, next])
    await chains.onConversation(next)
    const list = await folders.list()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ name: 'Demo', parentId: null, chainRoot: ulid(1) })
    expect(await folderOf(placements, 1)).toBe(list[0]?.id)
    expect(await folderOf(placements, 2)).toBe(list[0]?.id)
  })

  test('a second rollover reuses the folder and the successor lands at the top', async () => {
    const one = conversation(1, { title: 'Demo' })
    const two = conversation(2, { title: 'Demo 2', rolledFrom: ulid(1) })
    const three = conversation(3, { title: 'Demo 3', rolledFrom: ulid(2) })
    const { chains, folders, placements } = setup([one, two, three])
    await chains.onConversation(two)
    await chains.onConversation(three)
    expect(await folders.list()).toHaveLength(1)
    const chainId = (await folders.list())[0]?.id
    const inFolder = (await placements.all()).filter((p) => p.folderId === chainId).sort((a, b) => a.order - b.order)
    expect(inFolder.map((p) => p.conversationId)).toEqual([ulid(3), ulid(2), ulid(1)])
  })

  test('a chain inside a user folder nests the chain folder there', async () => {
    const root = conversation(1, { title: 'Demo' })
    const next = conversation(2, { title: 'Demo 2', rolledFrom: ulid(1) })
    const { chains, folders, placements } = setup([root, next])
    const work = await folders.create('Work', null)
    await placements.place(ulid(1), work?.id ?? '', 0)
    await chains.onConversation(next)
    const chain = (await folders.list()).find((f) => f.chainRoot === ulid(1))
    expect(chain?.parentId).toBe(work?.id ?? '')
    expect(await folderOf(placements, 1)).toBe(chain?.id)
  })

  test('a chain whose root sits in another chain folder joins that folder instead of nesting', async () => {
    const one = conversation(1, { title: 'Mobile' })
    const two = conversation(2, { title: 'Mobile 2', rolledFrom: ulid(1) })
    const three = conversation(3, { title: 'Mobile 3' })
    const four = conversation(4, { title: 'Mobile 3 2', rolledFrom: ulid(3) })
    const { chains, folders, placements } = setup([one, two, three, four])
    await chains.onConversation(two)
    const outer = (await folders.list())[0]
    await placements.place(ulid(3), outer?.id ?? '', await placements.top(outer?.id ?? ''))
    await chains.onConversation(four)
    expect(await folders.list()).toHaveLength(1)
    expect(await folderOf(placements, 3)).toBe(outer?.id)
    expect(await folderOf(placements, 4)).toBe(outer?.id)
  })

  test('a conversation without rolledFrom stays ungrouped', async () => {
    const plain = conversation(5)
    const { chains, placements } = setup([plain])
    await chains.onConversation(plain)
    expect(await placements.all()).toEqual([])
  })

  test('late successor joins chain whether its event comes before or after the predecessor closes', async () => {
    const root = conversation(1, { title: 'Demo' })
    const next = conversation(2, { title: 'Demo 2', rolledFrom: ulid(1) })
    const late = conversation(3, { title: 'Demo 3', rolledFrom: ulid(2) })
    const { chains, folders, placements, known } = setup([root, next])
    await chains.onConversation(next)
    const chainId = (await folders.list())[0]?.id
    known[0] = { ...root, status: 'closed' }
    known.push(late)
    await chains.onConversation(late)
    await chains.onConversation({ ...next, status: 'closed' })
    expect(await folderOf(placements, 3)).toBe(chainId)
    expect(await folders.list()).toHaveLength(1)
  })

  test('replaying the same event or an update does not move a successor again or recreate a removed folder', async () => {
    const root = conversation(1, { title: 'Demo' })
    const next = conversation(2, { title: 'Demo 2', rolledFrom: ulid(1) })
    const { chains, folders, placements } = setup([root, next])
    await chains.onConversation(next)
    const chain = (await folders.list())[0]
    const other = await folders.create('Other', null)
    await placements.place(ulid(2), other?.id ?? '', 0)
    await chains.onConversation({ ...next, updatedAt: 9 })
    expect(await folderOf(placements, 2)).toBe(other?.id)
    await folders.remove(chain?.id ?? '')
    await chains.onConversation(next)
    expect((await folders.list()).map((f) => f.id)).toEqual([other?.id ?? ''])
  })

  test('the chain folder keeps the root title even when the successor title is another conversation title', async () => {
    const root = conversation(1, { title: 'Demo' })
    const next = conversation(2, { title: 'Something else entirely', rolledFrom: ulid(1) })
    const { chains, folders } = setup([root, next])
    await chains.onConversation(next)
    expect((await folders.list())[0]?.name).toBe('Demo')
  })

  test('two unrelated conversations with the same title never share a chain folder', async () => {
    const a = conversation(1, { title: 'Demo' })
    const b = conversation(2, { title: 'Demo' })
    const a2 = conversation(3, { title: 'Demo 2', rolledFrom: ulid(1) })
    const { chains, folders, placements, known } = setup([a, b, a2])
    await chains.onConversation(a2)
    await chains.onConversation(b)
    expect(await folderOf(placements, 2)).toBeUndefined()
    expect(await folders.list()).toHaveLength(1)
    known.push(conversation(4, { title: 'Demo 2', rolledFrom: ulid(2) }))
    await chains.onConversation(conversation(4, { title: 'Demo 2', rolledFrom: ulid(2) }))
    const list = await folders.list()
    expect(list.map((f) => f.name)).toEqual(['Demo', 'Demo'])
    expect(new Set(list.map((f) => f.chainRoot)).size).toBe(2)
  })

  test('an unknown predecessor chains under its own id and a rolledFrom loop terminates', async () => {
    const orphan = conversation(2, { title: 'Demo 2', rolledFrom: ulid(1) })
    const { chains, folders } = setup([orphan])
    await chains.onConversation(orphan)
    expect((await folders.list())[0]).toMatchObject({ name: 'Demo 2', chainRoot: ulid(1) })
    const x = conversation(7, { title: 'X', rolledFrom: ulid(8) })
    const y = conversation(8, { title: 'Y', rolledFrom: ulid(7) })
    const looped = setup([x, y])
    await looped.chains.onConversation(x)
    expect(await looped.folders.list()).toHaveLength(1)
  })

  test('concurrent events for one chain create one folder', async () => {
    const root = conversation(1, { title: 'Demo' })
    const two = conversation(2, { title: 'Demo 2', rolledFrom: ulid(1) })
    const three = conversation(3, { title: 'Demo 3', rolledFrom: ulid(1) })
    const { chains, folders } = setup([root, two, three])
    await Promise.all([chains.onConversation(two), chains.onConversation(three)])
    expect(await folders.list()).toHaveLength(1)
  })
})
