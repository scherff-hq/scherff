import { createTerminalControl } from '../../src/terminal/control'
import { act } from 'react'
import { fireEvent, within as boundTo } from '@testing-library/react'
import type { Conversation } from '@scherff/sdk/browser'
import type { Boot, Folder, Placement, Prefs } from '@scherff/client/schemas'
import { applyBoot, createApiClient, createState, setUiLocale } from '@scherff/client'
import type { Ask, State } from '@scherff/client'
import { HostContext } from '../../src/host'
import { List } from '../../src/list/List'
import { SessionContext } from '../../src/session'
import type { Session } from '../../src/session'
import { InsetsOverrideContext } from '../../src/ui/safe'
import type { Insets } from '../../src/ui/safe'
import { ToastProvider } from '../../src/shell/Toast'
import { bootPayload, conversation, fakeApi, flush, manualTimers, message, ulid } from '../support'
import { hubHost } from '../support'
import { chatDeps } from '../chatDeps'
import { installDom } from '../dom'
import { renderUi } from '../render'
import type { UiRender } from '../render'

export interface ListRig {
  view: UiRender
  state: State
  api: ReturnType<typeof createApiClient>
  fake: ReturnType<typeof fakeApi>
  toasts: string[]
  timers: ReturnType<typeof manualTimers>
  stored: { prefs: Prefs }
  prompts: string[]
  opened: { tags: string[] }
  answers: { prompt: string | null; confirm: boolean }
  away: { value: boolean }
  rows(): string[]
  folderRows(): string[]
  update(change: () => void): void
  settle(): Promise<void>
}

export interface RigOptions {
  conversations?: Conversation[]
  live?: number[]
  folders?: Folder[]
  placements?: Placement[]
  prefs?: Partial<Prefs>
  locale?: 'en' | 'tr'
  boot?: Partial<Boot>
  width?: number
  fontScale?: number
  extra?: React.ReactNode
  keepStorage?: boolean
  insets?: Insets
  onMoveChat?: (conversationId: string) => void
}

export function folder(id: string, name: string, extra: Partial<Folder> = {}): Folder {
  return { id, name, parentId: null, ...extra }
}

export function placed(n: number, folderId: string, order = 0): Placement {
  return { conversationId: ulid(n), folderId, order }
}

export function liveEntry(n: number, machineName = 'mac', account?: string): Boot['dashboard']['sessions'][number] {
  return {
    conversationId: ulid(n),
    title: `Conversation ${String(n)}`,
    status: 'idle',
    machineId: 'm1',
    machineName,
    provider: 'claude',
    capabilities: {
      accounts: true,
      usage: true,
      context: true,
      handoff: true,
      rollover: true,
      compact: true,
      terminal: true,
      resume: true,
      pastSessions: true,
      subagents: true,
      login: false,
    },
    ...(account === undefined ? {} : { account }),
    actions: [],
  }
}

export function rig(options: RigOptions = {}): ListRig {
  installDom()
  if (options.keepStorage !== true) window.localStorage.clear()
  const locale = options.locale ?? 'en'
  setUiLocale(locale)
  const state = createState()
  const prefs: Prefs = { liveOnly: false, liveOnlyFolders: {}, pinned: [], ...options.prefs }
  const payload = bootPayload({
    locale,
    conversations: options.conversations ?? [],
    folders: options.folders ?? [],
    placements: options.placements ?? [],
    prefs,
    ...options.boot,
  })
  payload.dashboard = { ...payload.dashboard, sessions: (options.live ?? []).map((n) => liveEntry(n)) }
  applyBoot(state, payload)
  const fake = fakeApi('/app/')
  const stored = { prefs }
  fake.on('POST', 'prefs', (call) => {
    const patch = call.body as { liveOnly?: boolean; pinned?: string[]; liveOnlyFolders?: Record<string, boolean | null> }
    const folders = { ...stored.prefs.liveOnlyFolders }
    for (const [id, value] of Object.entries(patch.liveOnlyFolders ?? {})) {
      if (value === null) Reflect.deleteProperty(folders, id)
      else folders[id] = value
    }
    stored.prefs = { ...stored.prefs, liveOnly: patch.liveOnly ?? stored.prefs.liveOnly, pinned: patch.pinned ?? stored.prefs.pinned, liveOnlyFolders: folders }
    return { body: stored.prefs }
  })
  fake.on('GET', 'prefs', () => ({ body: stored.prefs }))
  fake.on('POST', 'folders/arrange', () => ({ body: {} }))
  fake.on('POST', 'intent', () => ({ body: { ok: true } }))
  fake.on('GET', 'folders', () => ({ body: { folders: state.folders, placements: state.placements } }))
  const api = createApiClient({ fetch: fake.fetch, base: '/app/' })
  const toasts: string[] = []
  const timers = manualTimers()
  const answers = { prompt: null as string | null, confirm: true }
  const prompts: string[] = []
  const opened = { tags: [] as string[] }
  const away = { value: false }
  const ask: Ask = {
    prompt: (text) => {
      prompts.push(text)
      return answers.prompt
    },
    confirm: () => answers.confirm,
  }
  const host = hubHost()
  const session: Session = {
    state,
    api,
    host,
    storage: undefined,
    schedule: timers.schedule,
    toast: (text) => {
      toasts.push(text)
    },
    leave: () => undefined,
    unauthorized: () => undefined,
    away: () => away.value,
    phone: () => false,
    terminal: createTerminalControl(),
    navigate: () => undefined,
    ...chatDeps(state, api),
  }
  const element = (
    <HostContext.Provider value={host}>
      <ToastProvider schedule={timers.schedule}>
        <SessionContext.Provider value={session}>
          <List
            ask={ask}
            {...(options.onMoveChat === undefined ? {} : { onMoveChat: options.onMoveChat })}
            onOpen={(tag) => {
              opened.tags.push(tag)
            }}
          />
          {options.extra}
        </SessionContext.Provider>
      </ToastProvider>
    </HostContext.Provider>
  )
  const view = renderUi(
    options.insets === undefined ? element : <InsetsOverrideContext.Provider value={options.insets}>{element}</InsetsOverrideContext.Provider>,
    {
      ...(options.width === undefined ? {} : { width: options.width }),
      ...(options.fontScale === undefined ? {} : { fontScale: options.fontScale }),
    },
  )
  Object.assign(view, boundTo(view.container))
  const titles = (selector: string): string[] =>
    [...view.container.querySelectorAll(selector)].map((el) => el.querySelector('[data-testid="name"]')?.textContent ?? '')
  return {
    view,
    state,
    api,
    fake,
    toasts,
    timers,
    stored,
    prompts,
    opened,
    answers,
    away,
    rows: () => titles('[data-testid^="row-"]'),
    folderRows: () => titles('[data-testid^="folder-"],[data-testid^="plugin-"]'),
    update(change) {
      act(() => {
        change()
      })
    },
    settle: flush,
  }
}

export const rowOf = (r: ListRig, n: number): HTMLElement | null => r.view.queryByTestId(`row-${ulid(n)}`)
export const folderOf = (r: ListRig, id: string): HTMLElement | null => r.view.queryByTestId(`folder-${id}`)

export function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('Missing element')
  return value
}

export const within = (el: Element | null, id: string): HTMLElement | null => el?.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? null

export function menuItem(r: ListRig, label: string): HTMLButtonElement | undefined {
  return [...r.view.container.ownerDocument.querySelectorAll<HTMLButtonElement>('[data-testid="menu-item"]')].find((b) => b.textContent === label)
}

export const menuItems = (r: ListRig): HTMLButtonElement[] => [
  ...r.view.container.ownerDocument.querySelectorAll<HTMLButtonElement>('[data-testid="menu-item"]'),
]

export function fireAt(el: Element | null, type: string, clientY: number): void {
  const win = must(el).ownerDocument.defaultView as unknown as { Event: typeof Event }
  const event = new win.Event(type, { bubbles: true, cancelable: true })
  Object.assign(event, { clientY })
  act(() => {
    must(el).dispatchEvent(event)
  })
}

export function typeInto(input: Element | null, text: string): void {
  fireEvent.change(must(input), { target: { value: text } })
  fireEvent.keyUp(must(input))
}

export function rgba(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16)
  return `rgba(${String((value >> 16) & 255)}, ${String((value >> 8) & 255)}, ${String(value & 255)}, 1.00)`
}

export const touch = (
  x: number,
): { touches: { identifier: number; clientX: number; clientY: number }[]; changedTouches: { identifier: number; clientX: number; clientY: number }[] } => ({
  touches: [{ identifier: 0, clientX: x, clientY: 5 }],
  changedTouches: [{ identifier: 0, clientX: x, clientY: 5 }],
})

export { act, bootPayload, conversation, fireEvent, message, ulid }
