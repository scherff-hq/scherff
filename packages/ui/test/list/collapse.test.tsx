import { expect, test } from 'bun:test'
import { applyFrame, createCollapsed } from '@scherff/client'
import { act, conversation, fireEvent, folder, folderOf, must, placed, rig } from './support'

function memory(seed: Record<string, string> = {}): Pick<Storage, 'getItem' | 'setItem'> & { data: Record<string, string> } {
  const data = { ...seed }
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value
    },
  }
}

test('saved state from before the split applies to All only', () => {
  const store = memory({ 'scherff.collapsed': '["a"]' })
  const collapsed = createCollapsed(store)
  expect(collapsed.has('all', 'a')).toBe(true)
  expect(collapsed.has('live', 'a')).toBe(false)
})

test('each tab keeps its own set and persists it under its own key', () => {
  const store = memory()
  const collapsed = createCollapsed(store)
  collapsed.toggle('live', 'a')
  expect(collapsed.has('all', 'a')).toBe(false)
  expect(JSON.parse(store.data['scherff.collapsed.live'] ?? '[]')).toEqual(['a'])
  expect(store.data['scherff.collapsed']).toBeUndefined()
  expect(createCollapsed(store).has('live', 'a')).toBe(true)
})

function switchTab(r: ReturnType<typeof rig>, liveOnly: boolean): void {
  act(() => {
    applyFrame(r.state, { kind: 'prefs', prefs: { ...r.state.prefs, liveOnly } })
  })
}

test('collapsing a folder in All leaves it open in Live and the other way round', () => {
  const r = rig({
    conversations: [conversation(1, { title: 'Inside', updatedAt: 5 })],
    live: [1],
    folders: [folder('a', 'A')],
    placements: [placed(1, 'a')],
  })
  const head = (): HTMLElement => must(folderOf(r, 'a'))
  fireEvent.click(head())
  expect(r.rows()).toEqual([])
  switchTab(r, true)
  expect(r.rows()).toEqual(['Inside'])
  fireEvent.click(head())
  expect(r.rows()).toEqual([])
  switchTab(r, false)
  expect(r.rows()).toEqual([])
  fireEvent.click(head())
  expect(r.rows()).toEqual(['Inside'])
  switchTab(r, true)
  expect(r.rows()).toEqual([])
})
