import { expect, test } from 'bun:test'
import { en, tr } from '@scherff/client'
import { bootApp, bootPayload, flush } from '../support'
import { conversation, fireEvent, folder, folderOf, liveEntry, menuItems, must, placed, rig, typeInto, ulid, within } from './support'
import type { ListRig } from './support'

const ended = (n: number, title: string) => conversation(n, { title, status: 'closed', updatedAt: 100 - n })
const open = (n: number, title: string) => conversation(n, { title, updatedAt: 100 - n })

function tap(rigged: ListRig, folderId: string): void {
  fireEvent.click(must(within(folderOf(rigged, folderId), 'flive')))
}

test('global live only hides every row that is not live', () => {
  const r = rig({ conversations: [open(1, 'Live one'), ended(2, 'Gone')], live: [1], prefs: { liveOnly: true } })
  expect(r.rows()).toEqual(['Live one'])
})

test('without any switch every row shows', () => {
  const r = rig({ conversations: [open(1, 'Live one'), ended(2, 'Gone')], live: [1] })
  expect(r.rows()).toEqual(['Live one', 'Gone'])
})

test('a folder switch filters only that subtree', () => {
  const r = rig({
    conversations: [open(1, 'A live'), ended(2, 'A gone'), open(3, 'B live'), ended(4, 'B gone'), ended(5, 'Loose gone')],
    live: [1, 3],
    folders: [folder('a', 'A'), folder('b', 'B')],
    placements: [placed(1, 'a'), placed(2, 'a'), placed(3, 'b'), placed(4, 'b')],
    prefs: { liveOnlyFolders: { a: true } },
  })
  expect(r.rows().sort()).toEqual(['A live', 'B gone', 'B live', 'Loose gone'])
})

test('a folder set to show all reads its ended conversations while the global switch stays on', () => {
  const r = rig({
    conversations: [open(1, 'Chain live'), ended(2, 'Chain old'), ended(3, 'Other old'), ended(4, 'Loose old')],
    live: [1],
    folders: [folder('chain', 'Chain'), folder('other', 'Other')],
    placements: [placed(1, 'chain'), placed(2, 'chain'), placed(3, 'other')],
    prefs: { liveOnly: true, liveOnlyFolders: { chain: false } },
  })
  expect(r.rows().sort()).toEqual(['Chain live', 'Chain old'])
  expect(r.folderRows()).toEqual(['Chain'])
})

test('the nearest explicit setting wins down the tree', () => {
  const r = rig({
    conversations: [ended(1, 'Deep old'), ended(2, 'Mid old')],
    folders: [folder('top', 'Top'), folder('mid', 'Mid', { parentId: 'top' }), folder('deep', 'Deep', { parentId: 'mid' })],
    placements: [placed(1, 'deep'), placed(2, 'mid')],
    prefs: { liveOnly: true, liveOnlyFolders: { top: false, mid: true, deep: false } },
  })
  expect(r.rows()).toEqual(['Deep old'])
})

test('a folder with nothing visible is hidden while filtering and back when the filter is off', () => {
  const r = rig({
    conversations: [open(1, 'Live'), ended(2, 'Old')],
    live: [1],
    folders: [folder('a', 'Has live'), folder('b', 'Only old')],
    placements: [placed(1, 'a'), placed(2, 'b')],
    prefs: { liveOnly: true },
  })
  expect(r.folderRows()).toEqual(['Has live'])
  const rest = rig({
    conversations: [open(1, 'Live'), ended(2, 'Old')],
    live: [1],
    folders: [folder('a', 'Has live'), folder('b', 'Only old')],
    placements: [placed(1, 'a'), placed(2, 'b')],
  })
  expect(rest.folderRows()).toEqual(['Has live', 'Only old'])
})

test('a folder whose only live conversation sits in a collapsed subfolder stays shown', () => {
  const r = rig({
    conversations: [open(1, 'Deep live'), ended(2, 'Old')],
    live: [1],
    folders: [folder('top', 'Top'), folder('sub', 'Sub', { parentId: 'top' })],
    placements: [placed(1, 'sub'), placed(2, 'top')],
    prefs: { liveOnly: true },
  })
  expect(r.folderRows()).toEqual(['Top', 'Sub'])
  fireEvent.click(must(folderOf(r, 'top')))
  expect(r.folderRows()).toEqual(['Top'])
  expect(folderOf(r, 'top')).not.toBeNull()
})

test('a live conversation inside a hidden subfolder does not keep its parent shown', () => {
  const r = rig({
    conversations: [open(1, 'Buried live')],
    live: [1],
    folders: [folder('top', 'Top'), folder('sub', 'Sub', { parentId: 'top', hidden: true })],
    placements: [placed(1, 'sub')],
    prefs: { liveOnly: true },
  })
  expect(r.folderRows()).toEqual([])
  expect(r.rows()).toEqual([])
})

test('pinned rows follow the rule of their folder and search combines with the live filter', () => {
  const r = rig({
    conversations: [open(1, 'Alpha live'), ended(2, 'Alpha old'), open(3, 'Beta live')],
    live: [1, 3],
    folders: [folder('f', 'F')],
    placements: [placed(2, 'f')],
    prefs: { liveOnly: true, pinned: [ulid(1), ulid(2)] },
  })
  expect(r.rows()).toEqual(['Alpha live', 'Beta live'])
  typeInto(r.view.getByTestId('search'), 'BETA')
  expect(r.rows()).toEqual(['Beta live'])
})

test('titles are exactly the conversation titles', () => {
  const r = rig({ conversations: [open(1, 'Fix login · 4f2a'), open(2, 'Fix login 2')] })
  expect(r.rows()).toEqual(['Fix login · 4f2a', 'Fix login 2'])
})

test('the global switch sends liveOnly and filters at once', async () => {
  const r = rig({ conversations: [open(1, 'Live'), ended(2, 'Old')], live: [1] })
  const sw = r.view.getByTestId('livesw')
  expect(sw.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(sw)
  await r.settle()
  expect(r.fake.calls.at(-1)).toEqual({ method: 'POST', path: 'prefs', body: { liveOnly: true } })
  expect(r.rows()).toEqual(['Live'])
  expect(sw.getAttribute('aria-checked')).toBe('true')
})

test('one tap on a folder row opens just that folder and a second tap goes back to inheriting', async () => {
  const r = rig({
    conversations: [open(1, 'Chain live'), ended(2, 'Chain old'), ended(3, 'Other old')],
    live: [1],
    folders: [folder('chain', 'Chain'), folder('other', 'Other')],
    placements: [placed(1, 'chain'), placed(2, 'chain'), placed(3, 'other')],
    prefs: { liveOnly: true },
  })
  expect(r.rows()).toEqual(['Chain live'])
  tap(r, 'chain')
  await r.settle()
  expect(r.fake.calls.at(-1)).toEqual({ method: 'POST', path: 'prefs', body: { liveOnlyFolders: { chain: false } } })
  expect(r.rows().sort()).toEqual(['Chain live', 'Chain old'])
  tap(r, 'chain')
  await r.settle()
  expect(r.fake.calls.at(-1)).toEqual({ method: 'POST', path: 'prefs', body: { liveOnlyFolders: { chain: null } } })
  expect(r.rows()).toEqual(['Chain live'])
})

test('with the global switch off one tap makes the folder live only', async () => {
  const r = rig({ conversations: [open(1, 'Live'), ended(2, 'Old')], live: [1], folders: [folder('f', 'F')], placements: [placed(1, 'f'), placed(2, 'f')] })
  tap(r, 'f')
  await r.settle()
  expect(r.fake.calls.at(-1)?.body).toEqual({ liveOnlyFolders: { f: true } })
  expect(r.rows()).toEqual(['Live'])
})

test('the folder row states its current setting in words, with inherited marked', () => {
  const states = (locale: 'en' | 'tr') => {
    const r = rig({
      locale,
      conversations: [open(1, 'a'), open(2, 'b'), open(3, 'c')],
      live: [1, 2, 3],
      folders: [folder('own', 'Own'), folder('inh', 'Inherit'), folder('all', 'All', { parentId: null })],
      placements: [placed(1, 'own'), placed(2, 'inh'), placed(3, 'all')],
      prefs: { liveOnly: true, liveOnlyFolders: { own: true, all: false } },
    })
    const chip = (id: string) => within(folderOf(r, id), 'flive')?.textContent
    return { own: chip('own'), inh: chip('inh'), all: chip('all') }
  }
  expect(states('en')).toEqual({ own: en['live.state_only'], inh: en['live.inherited'].replace('{state}', en['live.state_only']), all: en['live.state_all'] })
  expect(states('tr')).toEqual({ own: tr['live.state_only'], inh: tr['live.inherited'].replace('{state}', tr['live.state_only']), all: tr['live.state_all'] })
})

test('the folder menu offers all three states and marks the current one', async () => {
  const r = rig({
    folders: [folder('f', 'F')],
    conversations: [open(1, 'x')],
    placements: [placed(1, 'f')],
    prefs: { liveOnly: true, liveOnlyFolders: { f: false } },
  })
  fireEvent.contextMenu(must(folderOf(r, 'f')))
  const items = menuItems(r)
  const labels = items.map((item) => item.textContent)
  expect(labels).toContain(en['live.only'])
  expect(labels).toContain(en['live.all'])
  expect(labels).toContain(en['live.inherit'])
  const current = items.filter((item) => item.getAttribute('aria-current') === 'true').map((item) => item.textContent)
  expect(current).toEqual([en['live.all']])
  fireEvent.click(must(items.find((item) => item.textContent === en['live.inherit'])))
  await r.settle()
  expect(r.fake.calls.at(-1)?.body).toEqual({ liveOnlyFolders: { f: null } })
})

test('the settings survive a reload in a new window', async () => {
  const persisted = { liveOnly: false, liveOnlyFolders: {} as Record<string, boolean>, pinned: [] as string[] }
  const payload = () => {
    const boot = bootPayload({
      conversations: [open(1, 'Chain live'), ended(2, 'Chain old'), ended(3, 'Other old')],
      folders: [folder('chain', 'Chain'), folder('other', 'Other')],
      placements: [placed(1, 'chain'), placed(2, 'chain'), placed(3, 'other')],
      prefs: persisted,
    })
    boot.dashboard = { ...boot.dashboard, sessions: [liveEntry(1)] }
    return boot
  }
  const start = async () => {
    const app = bootApp((fake) => {
      fake.on('GET', 'boot', () => ({ body: payload() }))
      fake.on('POST', 'prefs', (call) => {
        const patch = call.body as { liveOnly?: boolean; liveOnlyFolders?: Record<string, boolean | null> }
        if (patch.liveOnly !== undefined) persisted.liveOnly = patch.liveOnly
        for (const [id, value] of Object.entries(patch.liveOnlyFolders ?? {})) {
          if (value === null) Reflect.deleteProperty(persisted.liveOnlyFolders, id)
          else persisted.liveOnlyFolders[id] = value
        }
        return { body: persisted }
      })
    })
    await flush()
    return app
  }
  const first = await start()
  fireEvent.click(first.view.getByTestId('livesw'))
  await flush()
  fireEvent.click(must(within(first.view.getByTestId('folder-chain'), 'flive')))
  await flush()
  first.view.unmount()
  const second = await start()
  const titles = [...second.view.container.querySelectorAll('[data-testid^="row-"] [data-testid="name"]')].map((el) => el.textContent).sort()
  expect(titles).toEqual(['Chain live', 'Chain old'])
  expect(second.view.getByTestId('livesw').getAttribute('aria-checked')).toBe('true')
})

test('the live switch carries the catalog words for its two segments', () => {
  const r = rig({ conversations: [open(1, 'Live one'), open(2, 'Live two'), ended(3, 'Gone')], live: [1, 2] })
  const sw = r.view.getByTestId('livesw')
  expect(sw.textContent).toContain(en['list.live_all'])
  expect(sw.textContent).toContain(en['list.live_short'])
  expect(sw.getAttribute('aria-label')).toBe(en['list.live_switch'])
})

test('the live switch changes the list at once, before the server has answered', async () => {
  const r = rig({ conversations: [open(1, 'Live one'), ended(2, 'Gone')], live: [1] })
  const gate = r.fake.hold('POST', 'prefs')
  fireEvent.click(r.view.getByTestId('livesw'))
  expect(r.rows()).toEqual(['Live one'])
  expect(r.view.getByTestId('livesw').getAttribute('aria-checked')).toBe('true')
  gate.release()
  await r.settle()
  expect(r.rows()).toEqual(['Live one'])
})

test('a folder switch changes the list at once and is undone with a notice when the server refuses', async () => {
  const r = rig({
    conversations: [open(1, 'A live'), ended(2, 'A gone')],
    live: [1],
    folders: [folder('a', 'A')],
    placements: [placed(1, 'a'), placed(2, 'a')],
  })
  r.fake.on('POST', 'prefs', () => ({ status: 500, body: { code: 'failed' } }))
  tap(r, 'a')
  expect(r.rows()).toEqual(['A live'])
  await r.settle()
  expect(r.rows().sort()).toEqual(['A gone', 'A live'])
  expect(r.toasts).toEqual([en['list.failed']])
})

test('a refused switch reloads the preferences instead of restoring an older snapshot', async () => {
  const r = rig({ conversations: [open(1, 'A live')], live: [1], folders: [folder('a', 'A')], placements: [placed(1, 'a')] })
  r.fake.on('POST', 'prefs', () => {
    r.stored.prefs = { ...r.stored.prefs, pinned: [ulid(1)] }
    return { status: 500, body: { code: 'failed' } }
  })
  tap(r, 'a')
  await r.settle()
  expect(r.fake.calls.filter((c) => c.method === 'GET' && c.path === 'prefs')).toHaveLength(1)
  expect(r.state.prefs.pinned).toEqual([ulid(1)])
  expect(r.state.prefs.liveOnlyFolders).toEqual({})
})
