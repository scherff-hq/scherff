import { expect, test } from 'bun:test'
import { en, setUiLocale, tr } from '@scherff/client'
import { act, conversation, fireEvent, menuItem, menuItems, must, rig, rowOf, ulid } from './support'

const chat = (n: number, extra = {}) => conversation(n, { kind: 'plugin', plugin: 'chat', title: `Chat ${String(n)}`, ...extra })

const boot = (answering: boolean) => ({
  dashboard: {
    mode: 'desk' as const,
    mirror: 'text' as const,
    sessions: [],
    machines: [],
    quota: {},
    plugins: [],
    alarms: [],
    jobs: [],
    chat: {
      connections: [{ id: 'c1', label: 'Key', kind: 'anthropic', models: [{ id: 'm-1', label: 'Model One' }] }],
      conversations: [{ conversationId: ulid(1), connectionId: 'c1', model: 'm-1', answering }],
    },
  },
})

const menuOf = (r: ReturnType<typeof rig>, n: number): void => {
  act(() => {
    fireEvent.contextMenu(must(rowOf(r, n)))
  })
}

const titles = (r: ReturnType<typeof rig>): (string | null)[] =>
  [...r.view.container.querySelectorAll('[data-testid^="plugin-"] [data-testid="name"]')].map((node) => node.textContent)

test('the chat group is titled as server chats and other plugin groups keep their names', () => {
  const r = rig({ conversations: [chat(1), conversation(2, { kind: 'plugin', plugin: 'alpha' })], boot: boot(false) })
  expect(titles(r)).toEqual(['alpha', en['server.group']])
  r.view.unmount()
  const turkish = rig({ conversations: [chat(1)], boot: boot(false), locale: 'tr' })
  expect(titles(turkish)).toEqual([tr['server.group']])
  setUiLocale('en')
})

test('the row menu of a chat has the chat items and a plain plugin row does not', () => {
  const r = rig({ conversations: [chat(1), conversation(2, { kind: 'plugin', plugin: 'alpha' })], boot: boot(false) })
  menuOf(r, 1)
  const labels = menuItems(r).map((node) => node.textContent)
  expect(labels).toEqual([en['pane.beside'], en['folder.move'], en['conversation.pin'], en['server.change_model'], en['server.close']])
  menuOf(r, 2)
  expect(menuItems(r).map((node) => node.textContent)).toEqual([en['pane.beside'], en['folder.move'], en['conversation.pin']])
})

test('the row menu stops an answering chat and offers moving only where a mover is given', async () => {
  const moved: string[] = []
  const r = rig({ conversations: [chat(1)], boot: boot(true), onMoveChat: (id) => void moved.push(id) })
  menuOf(r, 1)
  expect(must(menuItem(r, en['server.move'])).disabled).toBe(true)
  act(() => {
    fireEvent.click(must(menuItem(r, en['server.stop'])))
  })
  await r.settle()
  expect(r.fake.calls.filter((call) => call.path === 'intent').map((call) => call.body)).toEqual([
    { type: 'perform', action: { type: 'plugin.action', plugin: 'chat', kind: 'stop', payload: { conversationId: ulid(1) } } },
  ])
})
