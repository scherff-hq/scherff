import { act } from 'react'
import { InsetsOverrideContext } from '../../src/ui/safe'
import type { Insets } from '../../src/ui/safe'
import { fireEvent } from '@testing-library/react'
import type { Message } from '@scherff/sdk/browser'
import type { DashboardState, Folder, IntentResult, ListedDevice } from '@scherff/client/schemas'
import { setUiLocale } from '@scherff/client'
import { PAST_LIMIT } from '../../src/flows/ResumeSession'
import { ControlProvider } from '../../src/control/context'
import { OpenButton } from '../../src/control/OpenButton'
import { Santral } from '../../src/control/Santral'
import type { View } from '../../src/control/views'
import type { UiHost } from '../../src/host'
import { ListScreen } from '../../src/screens'
import { conversation, flush, sessionWrap, ulid } from '../support'
import { renderUi } from '../render'

export { flush, ulid }

type Session = DashboardState['sessions'][number]
type Machine = DashboardState['machines'][number]

export const CAPS = {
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
}

export const CLAUDE = { id: 'claude', label: 'Claude', capabilities: CAPS }

export function session(n: number, extra: Partial<Session> = {}): Session {
  return {
    conversationId: ulid(n),
    title: `Conversation ${String(n)}`,
    status: 'idle',
    machineId: 'm1',
    machineName: 'mac',
    provider: 'claude',
    capabilities: CAPS,
    actions: [{ action: { type: 'session.close', conversationId: ulid(n), confirm: false }, label: { code: 'button_stop' } }],
    ...extra,
  }
}

export function machines(): Machine[] {
  return [
    {
      id: 'm1',
      name: 'mac',
      online: true,
      favorites: [
        { label: 'api', path: '/work/api' },
        { label: 'web', path: '/work/web' },
      ],
      accounts: {
        claude: [
          { id: 'a1', label: 'main@x', isDefault: true, removable: false, usage: { fiveHour: { utilization: 42 }, sevenDay: { utilization: 7 } } },
          { id: 'a2', label: 'work@x', isDefault: false, removable: true, last: true },
          { id: 'a3', label: 'old@x', isDefault: false, removable: true, loggedOut: true },
        ],
      },
      providers: [CLAUDE],
    },
    {
      id: 'm2',
      name: 'pi',
      online: true,
      favorites: [{ label: 'lab', path: '/srv/lab', repo: 'https://github.com/o/lab' }],
      accounts: { claude: [{ id: 'b1', label: 'pi@x', isDefault: true, removable: false }] },
      providers: [CLAUDE],
    },
    { id: 'm3', name: 'old', online: false, favorites: [], accounts: {}, providers: [] },
  ]
}

export function dashboard(extra: Partial<DashboardState> = {}): DashboardState {
  return {
    mode: 'desk',
    mirror: 'summary',
    sync: false,
    sessions: [session(1)],
    machines: machines(),
    quota: { claude: { level: 'warn', max: 91 } },
    plugins: [],
    alarms: [],
    jobs: [],
    ...extra,
  }
}

export interface ControlRigOptions {
  dashboard?: DashboardState | undefined
  locale?: 'en' | 'tr'
  quotaWaitMs?: number
  folders?: Folder[]
  open?: boolean
  history?: Message[]
  phone?: boolean
  insets?: Insets
  devices?: ListedDevice[]
  width?: number
  fontScale?: number
  withoutControl?: boolean
  sidebar?: boolean
  section?: Exclude<View, 'cards'>
  host?: Partial<UiHost>
}

function hostOption(options: ControlRigOptions): { host?: Partial<UiHost> } {
  return options.host === undefined ? {} : { host: options.host }
}

function withInsets(element: React.ReactElement, insets: Insets | undefined): React.ReactElement {
  return insets === undefined ? element : <InsetsOverrideContext.Provider value={insets}>{element}</InsetsOverrideContext.Provider>
}

async function openSantral(
  rig: { press: (id: string) => void; show: (section: Exclude<View, 'cards'>) => Promise<void> },
  section: ControlRigOptions['section'],
): Promise<void> {
  rig.press('ctl-open')
  await flush()
  if (section !== undefined) await rig.show(section)
}

export async function controlRig(options: ControlRigOptions = {}) {
  const locale = options.locale ?? 'en'
  setUiLocale(locale)
  const toasts: string[] = []
  const confirms: string[] = []
  const answers = { confirm: true }
  const result = { value: { ok: true } as IntentResult, status: 200 }
  const history: Message[] = [...(options.history ?? [])]
  const devices = { list: [...(options.devices ?? [])], link: 'https://panel.example.test/pair#c=abc' }
  const navigated: string[] = []
  const past = { sessions: [] as { sessionId: string; cwd: string; title: string; mtime: number }[] }
  const dash = 'dashboard' in options ? options.dashboard : dashboard()
  const wrap = sessionWrap(
    <ControlProvider>
      {options.sidebar === true ? <ListScreen /> : null}
      <OpenButton />
      <Santral />
    </ControlProvider>,
    {
      boot: {
        locale,
        ...(options.quotaWaitMs === undefined ? {} : { quotaWaitMs: options.quotaWaitMs }),
        conversations: [conversation(1), ...(options.withoutControl === true ? [] : [conversation(2, { kind: 'control' })])],
        folders: options.folders ?? [],
        ...(dash === undefined ? {} : { dashboard: dash }),
      },
      toast: (text) => void toasts.push(String(text)),
      ...hostOption(options),
      setup: (fake) => {
        fake.on('GET', `messages?conversation=${ulid(2)}`, () => ({ body: { messages: history } }))
        fake.on('POST', 'intent', () => ({ status: result.status, body: result.value }))
        fake.on('POST', 'prefs', (call) => ({ body: { liveOnly: false, liveOnlyFolders: {}, pinned: [], ...(call.body as object) } }))
        fake.on('POST', 'logout', () => ({ body: {} }))
        fake.on('POST', 'logout-all', () => ({ body: {} }))
        fake.on('GET', 'devices', () => ({ body: { devices: devices.list } }))
        fake.on('POST', 'devices/pair', () => ({ body: { link: devices.link, expiresAt: Date.now() + 600_000 } }))
        fake.on('POST', 'devices/revoke', (call) => {
          devices.list = devices.list.filter((item) => item.id !== (call.body as { id: string }).id)
          return { body: {} }
        })
        fake.on('POST', 'folders', () => ({ body: {} }))
        const pastPath = (machine: string, cwd: string, provider: string): string =>
          `past-sessions?${new URLSearchParams({ machine, cwd, provider, limit: String(PAST_LIMIT) }).toString()}`
        for (const [machine, cwd, provider] of [
          ['m1', '/work/api', 'claude'],
          ['m1', '/work/web', 'claude'],
          ['m2', '/srv/lab', 'claude'],
          ['m1', '/work/api', 'gemini'],
          ['m4', '/work/api', 'gemini'],
        ] as const)
          fake.on('GET', pastPath(machine, cwd, provider), () => ({ body: { sessions: past.sessions.filter((session) => session.cwd === cwd) } }))
      },
    },
  )
  if (dash === undefined) wrap.state.dashboard = undefined
  wrap.session.phone = () => options.phone === true
  wrap.session.navigate = (url) => {
    navigated.push(url)
  }
  let left = 0
  wrap.session.leave = () => {
    left += 1
  }
  const view = renderUi(withInsets(wrap.element, options.insets), {
    width: options.width ?? 1280,
    ...(options.fontScale === undefined ? {} : { fontScale: options.fontScale }),
  })
  window.confirm = (text?: string) => {
    confirms.push(String(text))
    return answers.confirm
  }
  const press = (id: string | HTMLElement): void => {
    act(() => {
      fireEvent.click(typeof id === 'string' ? view.getByTestId(id) : id)
    })
  }
  const rig = {
    ...wrap,
    view,
    toasts,
    confirms,
    answers,
    result,
    history,
    devices,
    past,
    navigated,
    left: () => left,
    press,
    all: (id: string): HTMLElement[] => view.queryAllByTestId(id),
    by: (id: string, key: string, value: string): HTMLElement | undefined =>
      view.queryAllByTestId(id).find((node) => node.getAttribute(`data-${key}`) === value),
    host: wrap.session.host,
    one: (id: string): HTMLElement => view.getByTestId(id),
    text: (id: string): string => view.getByTestId(id).textContent,
    intents: (): unknown[] =>
      wrap.fake.calls
        .filter((call) => call.method === 'POST' && call.path === 'intent' && (call.body as { type?: string }).type !== 'readMark')
        .map((call) => (call.body as { action: unknown }).action),
    calls: (path: string) => wrap.fake.calls.filter((call) => call.path === path),
    update(change: () => void): void {
      act(() => {
        change()
      })
    },
    async show(section: Exclude<View, 'cards'>): Promise<void> {
      const back = view.queryByTestId('santral-back')
      if (back !== null) press(back)
      if (section === 'feed') {
        press('santral-pending')
        await flush()
        return
      }
      const card = view.queryAllByTestId('santral-card').find((node) => node.getAttribute('data-view') === section)
      if (card === undefined) throw new Error(`no ${section} card`)
      press(card)
      await flush()
    },
    async settle(): Promise<void> {
      await flush()
    },
  }
  if (options.open !== false) await openSantral(rig, options.section)
  return rig
}

export type ControlRig = Awaited<ReturnType<typeof controlRig>>

export function openMore(rig: { press: (target: HTMLElement) => void }, inside: Element | undefined): void {
  const found = inside?.querySelector<HTMLElement>('[data-testid=more]')
  if (found === null || found === undefined) throw new Error('no more button')
  rig.press(found)
}

export function openDetails(rig: { all: (id: string) => HTMLElement[]; press: (target: HTMLElement) => void }): void {
  for (const node of rig.all('detail-toggle')) if (node.getAttribute('aria-expanded') !== 'true') rig.press(node)
}

export function openRows(rig: { all: (id: string) => HTMLElement[]; press: (target: HTMLElement) => void }): void {
  for (const more of rig.all('more')) if (more.getAttribute('aria-expanded') !== 'true') rig.press(more)
}

export function pickProvider(rig: { one: (id: string) => HTMLElement; press: (target: HTMLElement) => void }, provider: string): void {
  const found = rig.one('quota-provider').querySelector<HTMLElement>(`[data-testid=choice][data-id=${provider}]`)
  if (found === null) throw new Error(`no ${provider} tab`)
  rig.press(found)
}
