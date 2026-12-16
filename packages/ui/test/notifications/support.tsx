import { act } from 'react'
import { fireEvent } from '@testing-library/react'
import type { Notification } from '@scherff/client/schemas'
import { setUiLocale } from '@scherff/client'
import { ControlProvider } from '../../src/control/context'
import { OpenButton } from '../../src/control/OpenButton'
import { Santral } from '../../src/control/Santral'
import { Bell } from '../../src/notifications/Bell'
import { Inbox } from '../../src/notifications/Inbox'
import { dashboard } from '../control/support'
import { conversation, flush, sessionWrap, ulid } from '../support'
import { renderUi } from '../render'

export { flush, ulid }

export function note(n: number, conversationId: string, extra: Partial<Notification> = {}): Notification {
  return {
    id: ulid(n),
    kind: 'reply',
    conversationId,
    folderId: null,
    messageId: ulid(n),
    title: `stored ${String(n)}`,
    preview: `Preview ${String(n)}`,
    createdAt: n,
    ...extra,
  }
}

export interface NotifyRigOptions {
  notifications?: Notification[]
  readState?: { conversationId: string; readUpTo?: string; unread: number }[]
  prefs?: { notificationsEnabled?: boolean }
  folders?: { id: string; name: string; parentId: string | null; muted?: boolean }[]
  placements?: { conversationId: string; folderId: string; order: number }[]
  locale?: 'en' | 'tr'
  width?: number
}

export function notifyRig(options: NotifyRigOptions = {}) {
  const locale = options.locale ?? 'en'
  setUiLocale(locale)
  const toasts: string[] = []
  const refused = { prefs: false, intent: false }
  const wrap = sessionWrap(
    <ControlProvider>
      <Bell />
      <OpenButton />
      <Santral />
      <Inbox />
    </ControlProvider>,
    {
      boot: {
        locale,
        dashboard: dashboard(),
        conversations: [conversation(1, { title: 'Demo' }), conversation(2, { title: 'Ocr' }), conversation(3, { kind: 'control', title: 'Control' })],
        readState: options.readState ?? [],
        notifications: options.notifications ?? [],
        prefs: { liveOnly: false, liveOnlyFolders: {}, pinned: [], ...(options.prefs ?? {}) },
        folders: options.folders ?? [],
        placements: options.placements ?? [],
      },
      toast: (text) => void toasts.push(String(text)),
      setup: (fake) => {
        fake.on('GET', `messages?conversation=${ulid(3)}`, () => ({ body: { messages: [] } }))
        fake.on('GET', 'devices', () => ({ body: { devices: [] } }))
        fake.on('POST', 'intent', () => ({ status: refused.intent ? 500 : 200, body: refused.intent ? { code: 'internal' } : { ok: true } }))
        fake.on('POST', 'prefs', (call) => ({
          status: refused.prefs ? 500 : 200,
          body: refused.prefs ? { code: 'internal' } : { liveOnly: false, liveOnlyFolders: {}, pinned: [], ...(call.body as object) },
        }))
      },
    },
  )
  const view = renderUi(wrap.element, { width: options.width ?? 1280 })
  const press = (id: string | HTMLElement): void => {
    act(() => {
      fireEvent.click(typeof id === 'string' ? view.getByTestId(id) : id)
    })
  }
  const mouseDown = (id: string): void => {
    act(() => {
      fireEvent.mouseDown(view.getByTestId(id))
    })
  }
  return {
    ...wrap,
    toasts,
    refused,
    view,
    press,
    mouseDown,
    all: (id: string): HTMLElement[] => view.queryAllByTestId(id),
    one: (id: string): HTMLElement => view.getByTestId(id),
    update(change: () => void): void {
      act(() => {
        change()
      })
    },
    calls: (path: string) => wrap.fake.calls.filter((call) => call.path === path),
  }
}
