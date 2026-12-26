import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, fireEvent } from '@testing-library/react'
import { en, setUiLocale, tr } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { controlRig, dashboard, flush, openDetails } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

type Panel = NonNullable<DashboardState['toolkit']>
type Status = NonNullable<DashboardState['machines'][number]['toolkit']>

const DPB = { id: 'dpb', name: 'dpb', kind: 'remote' as const, upstreamUrl: 'https://dpb.example/mcp', auth: 'header' as const, headerNames: ['Authorization'] }
const SHELL = { id: 'shell', name: 'shell', kind: 'stdio' as const, command: 'npx', args: ['-y', 'x'], envNames: ['KEY'], machines: 'all' as const }

const panel = (extra: Partial<Panel> = {}): Panel => ({
  entries: [{ entry: DPB, set: [] }],
  proxyBase: 'https://hub.example/agent/mcp',
  issued: ['m1'],
  ...extra,
})

const status = (extra: Partial<Status> = {}): Status => ({ credential: true, entries: [], found: [], ...extra })

function withToolkit(toolkit: Panel, reports: Record<string, Status> = {}): DashboardState {
  const base = dashboard({ toolkit })
  return { ...base, machines: base.machines.map((machine) => (reports[machine.id] === undefined ? machine : { ...machine, toolkit: reports[machine.id] })) }
}

async function opened(toolkit: Panel, reports: Record<string, Status> = {}, locale: 'en' | 'tr' = 'en'): Promise<ControlRig> {
  const rig = await controlRig({ dashboard: withToolkit(toolkit, reports), locale })
  await rig.show('toolkit')
  openDetails(rig)
  return rig
}

function type(rig: ControlRig, id: string, text: string): void {
  act(() => {
    fireEvent.change(rig.one(id), { target: { value: text } })
  })
}

test('the santral shows no toolkit card when the hub sent no toolkit block', async () => {
  const rig = await controlRig({ open: true })
  expect(rig.all('santral-card').some((card) => card.getAttribute('data-view') === 'toolkit')).toBe(false)
})

test('the card summary says none or counts the entries', async () => {
  const summary = async (entries: Panel['entries']): Promise<string> => {
    const rig = await controlRig({ dashboard: withToolkit(panel({ entries })), open: true })
    const text = rig.all('santral-card').find((node) => node.getAttribute('data-view') === 'toolkit')?.textContent ?? ''
    cleanup()
    return text
  }
  expect(await summary([])).toContain(en['toolkit.summary_none'])
  expect(
    await summary([
      { entry: DPB, set: [] },
      { entry: SHELL, set: [] },
    ]),
  ).toContain(en['toolkit.summary_count'].replace('{count}', '2'))
})

test('an entry shows its address and each header as set or not set without ever showing a value', async () => {
  const rig = await opened(panel({ entries: [{ entry: { ...DPB, headerNames: ['Authorization', 'X-Key'] }, set: ['X-Key'] }] }))
  expect(rig.text('toolkit-target')).toBe('https://dpb.example/mcp')
  const lines = rig.all('toolkit-secret')
  expect(lines.map((line) => [line.getAttribute('data-name'), line.getAttribute('data-set')])).toEqual([
    ['Authorization', 'false'],
    ['X-Key', 'true'],
  ])
  expect(rig.all('toolkit-secret-state').map((node) => node.textContent)).toEqual([en['toolkit.secret_unset'], en['toolkit.secret_set']])
  expect((rig.all('toolkit-secret-value')[0] as HTMLInputElement).value).toBe('')
  expect(rig.all('toolkit-secret-clear').length).toBe(1)
})

test('a header value is sent once and the field is emptied', async () => {
  const rig = await opened(panel())
  expect(rig.one('toolkit-secret-save').getAttribute('aria-disabled')).toBe('true')
  type(rig, 'toolkit-secret-value', 'Bearer abc')
  rig.press('toolkit-secret-save')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'toolkit.setSecret', id: 'dpb', field: 'header', name: 'Authorization', value: 'Bearer abc' }])
  expect((rig.one('toolkit-secret-value') as HTMLInputElement).value).toBe('')
})

test('clearing a set header sends an empty value', async () => {
  const rig = await opened(panel({ entries: [{ entry: DPB, set: ['Authorization'] }] }))
  rig.press('toolkit-secret-clear')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'toolkit.setSecret', id: 'dpb', field: 'header', name: 'Authorization', value: '' }])
})

test('a local command entry shows its command and takes environment values but has no edit button', async () => {
  const rig = await opened(panel({ entries: [{ entry: SHELL, set: [] }] }))
  expect(rig.text('toolkit-target')).toBe('npx -y x')
  expect(rig.text('detail-tag')).toBe(en['toolkit.kind_stdio'])
  type(rig, 'toolkit-secret-value', 'v')
  rig.press('toolkit-secret-save')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'toolkit.setSecret', id: 'shell', field: 'env', name: 'KEY', value: 'v' }])
  expect(rig.all('toolkit-edit').length).toBe(0)
})

test('adding a remote server checks the fields and then saves one entry with an id made from the name', async () => {
  const rig = await opened(panel({ entries: [] }))
  rig.press('toolkit-add')
  await flush()
  type(rig, 'toolkit-form-name', 'my server')
  rig.press('toolkit-save')
  await flush()
  expect(rig.text('toolkit-error')).toBe(en['toolkit.invalid_name'])
  type(rig, 'toolkit-form-name', 'My-Server')
  type(rig, 'toolkit-form-url', 'ftp://x')
  rig.press('toolkit-save')
  await flush()
  expect(rig.text('toolkit-error')).toBe(en['toolkit.invalid_url'])
  type(rig, 'toolkit-form-url', 'https://srv.example/mcp')
  type(rig, 'toolkit-form-headers', 'Authorization, X-Key')
  rig.press('toolkit-save')
  await flush()
  expect(rig.intents()).toEqual([
    {
      type: 'toolkit.save',
      entry: {
        id: 'my-server',
        name: 'My-Server',
        kind: 'remote',
        upstreamUrl: 'https://srv.example/mcp',
        auth: 'header',
        headerNames: ['Authorization', 'X-Key'],
      },
    },
  ])
  expect(rig.all('toolkit-form').length).toBe(0)
})

test('editing keeps the id and a bad header name is reported', async () => {
  const rig = await opened(panel())
  rig.press('toolkit-edit')
  await flush()
  expect((rig.one('toolkit-form-name') as HTMLInputElement).value).toBe('dpb')
  expect((rig.one('toolkit-form-headers') as HTMLInputElement).value).toBe('Authorization')
  type(rig, 'toolkit-form-headers', 'bad name')
  rig.press('toolkit-save')
  await flush()
  expect(rig.text('toolkit-error')).toBe(en['toolkit.invalid_headers'])
  type(rig, 'toolkit-form-headers', '')
  type(rig, 'toolkit-form-name', 'renamed')
  rig.press('toolkit-save')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'toolkit.save', entry: { ...DPB, name: 'renamed', auth: 'none', headerNames: [] } }])
})

test('removing asks first and sends the confirmation only after the answer', async () => {
  const rig = await opened(panel())
  rig.answers.confirm = false
  rig.press('toolkit-remove')
  await flush()
  expect(rig.confirms).toEqual([en['toolkit.remove_confirm'].replace('{name}', 'dpb')])
  expect(rig.intents()).toEqual([])
  rig.answers.confirm = true
  rig.press('toolkit-remove')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'toolkit.remove', id: 'dpb', confirm: true }])
})

test('a hub without a public address says remote servers cannot be written yet', async () => {
  const rig = await opened({ entries: [], issued: [] })
  expect(rig.text('toolkit-no-proxy')).toBe(en['toolkit.no_proxy'])
})

test('a machine row shows the access key, per entry state with its actions, found entries and renewing the key', async () => {
  const reports = {
    m1: status({
      entries: [
        { id: 'dpb', provider: 'claude', accountId: 'a1', state: 'clash' },
        { id: 'dpb', provider: 'claude', accountId: 'a2', state: 'changed' },
        { id: 'dpb', provider: 'gemini', accountId: 'default', state: 'written' },
      ],
      found: [{ provider: 'claude', accountId: 'a1', name: 'other', kind: 'remote', url: 'https://other.example/mcp', headerNames: ['Authorization'] }],
    }),
  }
  const rig = await opened(panel(), reports)
  expect(rig.text('toolkit-credential')).toBe(en['toolkit.credential_issued'])
  expect(rig.all('toolkit-state').map((node) => node.getAttribute('data-state'))).toEqual(['clash', 'changed'])
  expect(rig.all('toolkit-written').map((node) => node.textContent)).toEqual([`dpb${en['toolkit.written_one']}`])
  rig.press('toolkit-import')
  await flush()
  rig.press('toolkit-forget')
  await flush()
  rig.press('toolkit-use-ours')
  await flush()
  rig.press('toolkit-rotate')
  await flush()
  expect(rig.intents()).toEqual([
    { type: 'toolkit.import', machineId: 'm1', provider: 'claude', accountId: 'a1', name: 'other' },
    { type: 'toolkit.forget', machineId: 'm1', provider: 'claude', accountId: 'a2', name: 'dpb' },
    { type: 'toolkit.replace', machineId: 'm1', provider: 'claude', accountId: 'a1', id: 'dpb' },
    { type: 'toolkit.rotateCredential', machineId: 'm1' },
  ])
  expect(rig.confirms).toEqual([en['toolkit.use_ours_confirm'].replace('{name}', 'dpb')])
})

test('a healthy entry takes one line per machine however many accounts it is written to, and problems come first', async () => {
  const line = (id: string, accountId: string, state: 'written' | 'missing' = 'written') => ({ id, provider: 'claude', accountId, state })
  const rig = await opened(panel(), {
    m1: status({ entries: [line('dpb', 'a1'), line('files', 'a1'), line('dpb', 'a2'), line('files', 'a2', 'missing'), line('dpb', 'a3')] }),
  })
  expect(rig.all('toolkit-state').map((node) => [node.getAttribute('data-id'), node.getAttribute('data-state')])).toEqual([['files', 'missing']])
  expect(rig.all('toolkit-written').map((node) => node.textContent)).toEqual([
    `dpb${en['toolkit.written_count'].replace('{count}', '3')}`,
    `files${en['toolkit.written_one']}`,
  ])
})

test('a machine that has not reported shows no machine row and the screen is in Turkish', async () => {
  const rig = await opened(panel({ issued: [] }), { m1: status() }, 'tr')
  expect(rig.all('toolkit-machine').length).toBe(1)
  expect(rig.text('toolkit-credential')).toBe(tr['toolkit.credential_none'])
  expect(rig.text('toolkit-intro')).toBe(tr['toolkit.intro'])
  expect(rig.all('detail-tag')[0]?.textContent).toBe(tr['toolkit.kind_remote'])
})

test('the result of the last check is shown with its reason and can be asked for again', async () => {
  const at = new Date(2026, 0, 5, 14, 30).getTime()
  const shownFor = async (check: Panel['entries'][number]['check'], locale: 'en' | 'tr' = 'en') => {
    cleanup()
    return opened(panel({ entries: [{ entry: DPB, set: ['Authorization'], ...(check === undefined ? {} : { check }) }] }), {}, locale)
  }
  const none = await shownFor(undefined)
  expect([none.all('toolkit-check-line').length, none.all('toolkit-check').length]).toEqual([0, 0])
  const ok = await shownFor({ state: 'ok', at, tools: 19 })
  expect(ok.text('toolkit-check-text')).toContain('Works, 19 tools · ')
  expect(ok.all('toolkit-check-hint').length).toBe(0)
  ok.press('toolkit-check')
  await flush()
  expect(ok.intents()).toEqual([{ type: 'toolkit.check', id: 'dpb' }])
  const down = await shownFor({ state: 'unreachable', at, status: 502 })
  expect(down.text('toolkit-check-text')).toContain(`${en['toolkit.check_unreachable']} (502)`)
  const refused = await shownFor({ state: 'refused', at, hint: 'bearer' }, 'tr')
  expect(refused.text('toolkit-check-text')).toContain(tr['toolkit.check_refused'])
  expect(refused.text('toolkit-check-hint')).toBe(tr['toolkit.check_bearer'])
  const busy = await shownFor({ state: 'checking', at })
  expect(busy.text('toolkit-check-text')).toBe(en['toolkit.check_checking'])
  expect(busy.one('toolkit-check').getAttribute('aria-disabled')).toBe('true')
})

test('closed rows say how many machines are ready, what is missing and which machine has a problem', async () => {
  const line = (state: 'written' | 'clash') => status({ entries: [{ id: 'dpb', provider: 'claude', accountId: 'a1', state }] })
  const notes = async (set: string[], reports: Record<string, Status>): Promise<(string | null)[]> => {
    cleanup()
    const rig = await controlRig({ dashboard: withToolkit(panel({ entries: [{ entry: DPB, set }] }), reports) })
    await rig.show('toolkit')
    return rig.all('detail-note').map((node) => node.textContent)
  }
  expect(await notes(['Authorization'], { m1: line('written'), m2: line('written') })).toEqual(['ready on 2/2 machines', '1 tools ready', '1 tools ready'])
  expect((await notes([], { m1: line('written') }))[0]).toBe(en['toolkit.needs_value'])
  expect(await notes(['Authorization'], { m1: line('written'), m2: line('clash') })).toEqual(['ready on 1/2 machines', '1 tools ready', '1 problems'])
})

test('a machine with a problem comes open so its action is in sight, a healthy one comes closed', async () => {
  const line = (state: 'written' | 'clash') => status({ entries: [{ id: 'dpb', provider: 'claude', accountId: 'a1', state }] })
  const rig = await controlRig({ dashboard: withToolkit(panel(), { m1: line('written'), m2: line('clash') }) })
  await rig.show('toolkit')
  expect(rig.all('toolkit-state').map((node) => node.getAttribute('data-state'))).toEqual(['clash'])
  expect(rig.all('toolkit-use-ours').length).toBe(1)
})
