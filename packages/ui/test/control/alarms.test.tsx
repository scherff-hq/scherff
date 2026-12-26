import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, fireEvent } from '@testing-library/react'
import { en, setUiLocale, tr } from '@scherff/client'
import type { AlarmEntry, AlarmLimits } from '@scherff/client/schemas'
import { must } from '../list/support'
import { controlRig, dashboard, flush, openRows, ulid } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const LIMITS: AlarmLimits = {
  lateAfterSeconds: 60,
  minIntervalMinutes: 5,
  maxActive: 100,
  maxActivePerSession: 10,
  pauseAfterFailures: 5,
  awaitTimeoutSeconds: 600,
  reconnectTimeoutSeconds: 120,
  runsDays: 60,
}

const NOW = Date.now()

function alarm(n: number, extra: Partial<AlarmEntry> = {}): AlarmEntry {
  return {
    id: ulid(n),
    title: `Alarm ${String(n)}`,
    status: 'active',
    target: 'session',
    machineId: 'm1',
    machineName: 'mac',
    machineOnline: true,
    createdBy: { kind: 'user', via: 'web' },
    schedule: { kind: 'cron', cron: '0 * * * *', timezone: 'UTC' },
    nextRunAt: NOW + 3_600_000,
    notifyOnFire: false,
    ...extra,
  }
}

const ALARMS = [
  alarm(1),
  alarm(2, { createdBy: { kind: 'session', title: 'ocr-check' } }),
  alarm(3, { status: 'paused' }),
  alarm(4, { status: 'done' }),
  alarm(5, { status: 'cancelled' }),
]

async function opened(
  alarms: AlarmEntry[] = ALARMS,
  settings: { defaults: AlarmLimits; effective: AlarmLimits } | null = { defaults: LIMITS, effective: LIMITS },
  locale: 'en' | 'tr' = 'en',
) {
  const rig = await controlRig({ dashboard: dashboard({ alarms, ...(settings === null ? {} : { alarmSettings: settings }) }), locale })
  await rig.show('alarms')
  if (settings !== null) rig.press('alarm-settings-toggle')
  openRows(rig)
  return rig
}

const rowIds = (rig: ControlRig, section: string): (string | null)[] => within(rig, section).map((row) => row.getAttribute('data-id'))

function within(rig: ControlRig, section: string): HTMLElement[] {
  const holder = must(rig.by('alarm-section', 'section', section))
  return [...holder.querySelectorAll<HTMLElement>('[data-testid=alarm]')]
}

const rowOf = (rig: ControlRig, id: string): HTMLElement => must(rig.by('alarm', 'id', id))
const button = (row: HTMLElement, id: string): HTMLElement | null => row.querySelector<HTMLElement>(`[data-testid=${id}]`)

test('card opens the alarms view and counts the active alarms', async () => {
  const rig = await controlRig({ dashboard: dashboard({ alarms: ALARMS }) })
  const card = must(rig.by('santral-card', 'view', 'alarms'))
  expect(card.querySelector('[data-testid=santral-card-title]')?.textContent).toBe(en['control.alarms'])
  expect(card.querySelector('[data-testid=santral-card-summary]')?.textContent).toBe(en['control.alarms_summary'].replace('{active}', '2'))
  await rig.show('alarms')
  expect(rig.one('santral-title').textContent).toBe(en['control.alarms'])
  expect(rig.all('alarms').length).toBe(1)
})

test('the card title is Alarmlar in Turkish', async () => {
  const rig = await controlRig({ dashboard: dashboard({ alarms: ALARMS }), locale: 'tr' })
  expect(must(rig.by('santral-card', 'view', 'alarms')).querySelector('[data-testid=santral-card-title]')?.textContent).toBe('Alarmlar')
})

test('three sections with counts', async () => {
  const rig = await opened()
  expect(rowIds(rig, 'active')).toEqual([ulid(1), ulid(2)])
  expect(rowIds(rig, 'paused')).toEqual([ulid(3)])
  expect(rowIds(rig, 'finished')).toEqual([ulid(4), ulid(5)])
  const heading = (section: string): string => must(rig.by('alarm-section', 'section', section)).querySelector('[role=heading]')?.textContent ?? ''
  expect(heading('active')).toContain('(2)')
  expect(heading('paused')).toContain('(1)')
  expect(heading('finished')).toContain('(2)')
})

test('a row shows title, creator, machine, frequency and next run', async () => {
  const rig = await opened()
  const row = rowOf(rig, ulid(2))
  expect(row.querySelector('[data-testid=alarm-title]')?.textContent).toBe('Alarm 2')
  expect(row.querySelector('[data-testid=alarm-creator]')?.textContent).toBe(en['alarms.by_session'].replace('{title}', 'ocr-check'))
  expect(row.querySelector('[data-testid=alarm-machine]')?.textContent).toBe(en['alarms.machine'].replace('{name}', 'mac'))
  expect(row.querySelector('[data-testid=alarm-frequency]')?.textContent).toContain(en['alarms.every_hour'])
  expect(row.querySelector('[data-testid=alarm-next]')?.textContent).not.toBe('')
})

test('live rows offer pause, cancel, archive and remove, paused rows resume, finished rows archive and remove', async () => {
  const rig = await opened()
  const ids = (row: HTMLElement): string[] =>
    ['alarm-pause', 'alarm-resume', 'alarm-cancel', 'alarm-archive', 'alarm-restore', 'alarm-remove'].filter((id) => button(row, id) !== null)
  expect(ids(rowOf(rig, ulid(1)))).toEqual(['alarm-pause', 'alarm-cancel', 'alarm-archive', 'alarm-remove'])
  expect(ids(rowOf(rig, ulid(3)))).toEqual(['alarm-resume', 'alarm-cancel', 'alarm-archive', 'alarm-remove'])
  expect(ids(rowOf(rig, ulid(4)))).toEqual(['alarm-archive', 'alarm-remove'])
  expect(ids(rowOf(rig, ulid(5)))).toEqual(['alarm-archive', 'alarm-remove'])
})

test('a closed row shows the title, the rhythm with the machine and the due time, and keeps the actions behind the more button', async () => {
  const rig = await controlRig({ dashboard: dashboard({ alarms: [alarm(1), alarm(2, { schedule: { kind: 'once', runAt: NOW + 3_600_000 } })] }) })
  await rig.show('alarms')
  const row = rowOf(rig, ulid(1))
  expect(row.querySelector('[data-testid=alarm-sub]')?.textContent).toBe(`${en['alarms.every_hour']} · mac`)
  expect(row.querySelector('[data-testid=alarm-due]')?.textContent).not.toBe('')
  expect(rowOf(rig, ulid(2)).querySelector('[data-testid=alarm-sub]')?.textContent).toBe(`${en['alarms.once']} · mac`)
  expect(button(row, 'alarm-pause')).toBeNull()
  expect(row.querySelector('[data-testid=alarm-creator]')).toBeNull()
  rig.press(must(button(row, 'more')))
  expect(button(row, 'alarm-pause')).not.toBeNull()
  expect(row.querySelector('[data-testid=alarm-creator]')).not.toBeNull()
})

test('a live alarm whose last run went wrong says so without being opened, a healthy one does not', async () => {
  const run = { scheduledFor: NOW - 60_000, late: false, skipped: 0 }
  const rig = await controlRig({
    dashboard: dashboard({ alarms: [alarm(1, { lastRun: { ...run, state: 'failed' } }), alarm(2, { lastRun: { ...run, state: 'delivered' } })] }),
  })
  await rig.show('alarms')
  expect(rowOf(rig, ulid(1)).querySelector('[data-testid=alarm-trouble]')?.textContent).toBe(`${en['alarms.last']}: ${en['alarms.state_failed']}`)
  expect(rowOf(rig, ulid(2)).querySelector('[data-testid=alarm-trouble]')).toBeNull()
})

test('pause and resume perform their actions at once', async () => {
  const rig = await opened()
  rig.press(must(button(rowOf(rig, ulid(1)), 'alarm-pause')))
  await flush()
  rig.press(must(button(rowOf(rig, ulid(3)), 'alarm-resume')))
  await flush()
  expect(rig.intents()).toEqual([
    { type: 'alarm.pause', alarmId: ulid(1) },
    { type: 'alarm.resume', alarmId: ulid(3) },
  ])
})

test('cancel asks first and performs alarm.cancel', async () => {
  const rig = await opened()
  const cancel = (): HTMLElement => must(button(rowOf(rig, ulid(1)), 'alarm-cancel'))
  rig.answers.confirm = false
  rig.press(cancel())
  await flush()
  expect(rig.confirms).toEqual([en['alarms.cancel_confirm'].replace('{title}', 'Alarm 1')])
  expect(rig.intents()).toEqual([])
  rig.answers.confirm = true
  rig.press(cancel())
  await flush()
  expect(rig.intents()).toEqual([{ type: 'alarm.cancel', alarmId: ulid(1) }])
})

test('remove asks first and performs alarm.remove', async () => {
  const rig = await opened()
  const remove = (): HTMLElement => must(button(rowOf(rig, ulid(4)), 'alarm-remove'))
  rig.answers.confirm = false
  rig.press(remove())
  await flush()
  expect(rig.confirms).toEqual([en['archive.remove_alarm_confirm'].replace('{title}', 'Alarm 4')])
  expect(rig.intents()).toEqual([])
  rig.answers.confirm = true
  rig.press(remove())
  await flush()
  expect(rig.intents()).toEqual([{ type: 'alarm.remove', alarmId: ulid(4) }])
})

test('archived alarms leave the sections and wait in a collapsed archive that can restore them', async () => {
  const rig = await opened([alarm(1), alarm(2, { archivedAt: NOW }), alarm(3, { status: 'done', archivedAt: NOW })])
  expect(rowIds(rig, 'active')).toEqual([ulid(1)])
  expect(rig.all('alarm').length).toBe(1)
  const toggle = rig.one('alarm-archive-section-toggle')
  expect(toggle.getAttribute('aria-label')).toBe(en['archive.expand'])
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(toggle.textContent).toContain(`${en['archive.section'].toUpperCase()} (2)`)
  rig.press(toggle)
  await flush()
  expect(rig.one('alarm-archive-section-toggle').getAttribute('aria-expanded')).toBe('true')
  expect(rig.all('alarm').length).toBe(3)
  openRows(rig)
  const restore = must(button(rowOf(rig, ulid(2)), 'alarm-restore'))
  expect(restore.textContent).toBe(en['archive.restore'])
  expect(button(rowOf(rig, ulid(2)), 'alarm-pause')).not.toBeNull()
  expect(button(rowOf(rig, ulid(2)), 'alarm-cancel')).not.toBeNull()
  expect(button(rowOf(rig, ulid(3)), 'alarm-pause')).toBeNull()
  expect(button(rowOf(rig, ulid(3)), 'alarm-cancel')).toBeNull()
  rig.press(restore)
  await flush()
  expect(rig.intents()).toEqual([{ type: 'alarm.restore', alarmId: ulid(2) }])
})

test('archive performs alarm.archive at once and the bulk button archives the finished one-shot alarms', async () => {
  const rig = await opened([alarm(1), alarm(4, { status: 'done', schedule: { kind: 'once', runAt: NOW - 1000 } })])
  rig.press(must(button(rowOf(rig, ulid(1)), 'alarm-archive')))
  await flush()
  rig.press(rig.one('alarms-archive-finished'))
  await flush()
  expect(rig.intents()).toEqual([{ type: 'alarm.archive', alarmId: ulid(1) }, { type: 'alarm.archiveFinished' }])
  expect(rig.one('alarms-archive-finished').textContent).toBe(en['archive.finished'])
})

test('the bulk button is hidden when no one-shot alarm is done', async () => {
  const rig = await opened([alarm(1), alarm(5, { status: 'cancelled' })])
  expect(rig.all('alarms-archive-finished').length).toBe(0)
})

test('offline machine and late, failed rows render their texts', async () => {
  const rig = await opened([
    alarm(1, { machineOnline: false }),
    alarm(2, { lastRun: { state: 'delivered', scheduledFor: NOW - 60_000, late: true, skipped: 1 } }),
    alarm(3, { lastRun: { state: 'failed', scheduledFor: NOW - 60_000, late: false, skipped: 0, errorCode: 'alarm_unknown' } }),
    alarm(4, { lastRun: { state: 'waiting', scheduledFor: NOW - 60_000, late: false, skipped: 0 } }),
  ])
  expect(rowOf(rig, ulid(1)).querySelector('[data-testid=alarm-machine]')?.textContent).toContain(en['alarms.offline'])
  const last = (n: number): string => rowOf(rig, ulid(n)).querySelector('[data-testid=alarm-last]')?.textContent ?? ''
  expect(last(2)).toContain(en['alarms.late'])
  expect(last(2)).toContain(en['alarms.skipped'].replace('{count}', '1'))
  expect(last(3)).toContain('There is no such alarm')
  expect(last(4)).toContain(en['alarms.queued'])
  expect(rowOf(rig, ulid(1)).querySelector('[data-testid=alarm-last]')).toBeNull()
})

test('row actions are buttons with their name written on them', async () => {
  const rig = await opened(ALARMS)
  const text = (n: number, id: string): string | null => must(button(rowOf(rig, ulid(n)), id)).textContent
  expect(text(1, 'alarm-pause')).toBe(en['alarms.pause'])
  expect(text(3, 'alarm-resume')).toBe(en['alarms.resume'])
  expect(text(1, 'alarm-cancel')).toBe(en['alarms.cancel'])
  expect(text(1, 'alarm-archive')).toBe(en['archive.archive'])
  expect(text(4, 'alarm-remove')).toBe(en['archive.remove'])
})

test('an empty list says so', async () => {
  const rig = await opened([])
  expect(rig.one('alarms').textContent).toContain(en['alarms.empty'])
})

test('strings follow the locale', async () => {
  const rig = await opened(ALARMS, null, 'tr')
  expect(rowOf(rig, ulid(1)).querySelector('[data-testid=alarm-frequency]')?.textContent).toContain(tr['alarms.every_hour'])
  expect(button(rowOf(rig, ulid(1)), 'alarm-pause')?.textContent).toBe(tr['alarms.pause'])
})

const limit = (rig: ControlRig, key: string): HTMLInputElement => must(rig.by('alarm-limit', 'key', key)) as HTMLInputElement
const type = (rig: ControlRig, key: string, value: string): void => {
  act(() => {
    fireEvent.change(limit(rig, key), { target: { value } })
  })
}

test('settings show each limit with its default and value', async () => {
  const rig = await opened(ALARMS, { defaults: LIMITS, effective: { ...LIMITS, maxActive: 40 } })
  expect(rig.all('alarm-limit').length).toBe(8)
  expect(limit(rig, 'maxActive').value).toBe('40')
  expect(limit(rig, 'lateAfterSeconds').value).toBe('60')
  const field = must(rig.by('alarm-limit-row', 'key', 'maxActive'))
  expect(field.textContent).toContain(en['alarms.limit_maxActive'])
  expect(field.textContent).toContain(en['alarms.settings_default'].replace('{value}', '100'))
})

test('the limits stay folded until they are opened', async () => {
  const rig = await opened()
  rig.press('alarm-settings-toggle')
  expect(rig.all('alarm-limit').length).toBe(0)
  expect(rig.all('alarm-settings').length).toBe(1)
})

test('settings are hidden when the hub sends none', async () => {
  const rig = await opened(ALARMS, null)
  expect(rig.all('alarm-settings').length).toBe(0)
})

test('settings save sends only changed keys', async () => {
  const rig = await opened()
  type(rig, 'maxActive', '50')
  type(rig, 'runsDays', '30')
  rig.press('alarm-settings-save')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'alarm.settings', patch: { maxActive: 50, runsDays: 30 } }])
})

test('invalid settings show the field error and send nothing', async () => {
  const rig = await opened()
  type(rig, 'maxActivePerSession', '500')
  rig.press('alarm-settings-save')
  await flush()
  expect(rig.intents()).toEqual([])
  expect(rig.text('alarm-settings-error')).toBe(en['alarms.settings_invalid'].replace('{field}', en['alarms.limit_maxActivePerSession']))
})

test('reset sends null for that key', async () => {
  const rig = await opened(ALARMS, { defaults: LIMITS, effective: { ...LIMITS, maxActive: 40 } })
  rig.press(must(must(rig.by('alarm-limit-row', 'key', 'maxActive')).querySelector<HTMLElement>('[data-testid=alarm-limit-reset]')))
  await flush()
  expect(rig.intents()).toEqual([{ type: 'alarm.settings', patch: { maxActive: null } }])
})

test('a refusal from the hub is shown as a toast', async () => {
  const rig = await opened()
  rig.result.value = { ok: false, code: 'alarm_bad_limits', params: { field: 'maxActive' } }
  type(rig, 'maxActive', '50')
  rig.press('alarm-settings-save')
  await flush()
  expect(rig.toasts.length).toBe(1)
})

test('a null runsDays shows an empty field with the forever placeholder and a number saves as days', async () => {
  const rig = await opened(ALARMS, { defaults: LIMITS, effective: { ...LIMITS, runsDays: null } })
  expect(limit(rig, 'runsDays').value).toBe('')
  expect(limit(rig, 'runsDays').placeholder).toBe(en['alarms.keep_forever'])
  type(rig, 'runsDays', '30')
  rig.press('alarm-settings-save')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'alarm.settings', patch: { runsDays: 30 } }])
})

test('clearing runsDays saves it as forever', async () => {
  const rig = await opened()
  type(rig, 'runsDays', '')
  rig.press('alarm-settings-save')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'alarm.settings', patch: { runsDays: 'forever' } }])
})

test('save is disabled until a limit changes', async () => {
  const rig = await opened()
  const save = (): HTMLElement => rig.one('alarm-settings-save')
  expect(save().getAttribute('aria-disabled')).toBe('true')
  rig.press(save())
  await flush()
  expect(rig.intents()).toEqual([])
  type(rig, 'maxActive', '50')
  expect(save().getAttribute('aria-disabled')).not.toBe('true')
  type(rig, 'maxActive', '100')
  expect(save().getAttribute('aria-disabled')).toBe('true')
})

test('every limit row has a label, a field and the same structure', async () => {
  const rig = await opened(ALARMS, { defaults: LIMITS, effective: { ...LIMITS, maxActive: 40 } })
  for (const row of rig.all('alarm-limit-row')) expect(row.querySelectorAll('[data-testid=alarm-limit]').length).toBe(1)
})

test('a one-shot shows a single When line and no next line', async () => {
  const rig = await opened([alarm(1, { schedule: { kind: 'once', runAt: NOW + 3_600_000 } }), alarm(2)])
  const once = rowOf(rig, ulid(1))
  expect(once.querySelector('[data-testid=alarm-when]')?.textContent).toContain(en['alarms.when'])
  expect(once.querySelector('[data-testid=alarm-frequency]')).toBeNull()
  expect(once.querySelector('[data-testid=alarm-next]')).toBeNull()
  const cron = rowOf(rig, ulid(2))
  expect(cron.querySelector('[data-testid=alarm-when]')).toBeNull()
  expect(cron.querySelector('[data-testid=alarm-frequency]')).not.toBeNull()
  expect(cron.querySelector('[data-testid=alarm-next]')).not.toBeNull()
})

test('every opened row lists its details in the same order with the buttons after them', async () => {
  const rig = await opened([
    alarm(1, { title: 'x'.repeat(80), lastRun: { state: 'delivered', scheduledFor: NOW - 60_000, late: false, skipped: 0 } }),
    alarm(2, { lastRun: { state: 'failed', scheduledFor: NOW - 60_000, late: false, skipped: 0 } }),
  ])
  const order = (row: HTMLElement): string[] =>
    [...row.querySelectorAll<HTMLElement>('[data-testid]')]
      .map((node) => node.getAttribute('data-testid') ?? '')
      .filter((id) =>
        ['alarm-title', 'alarm-pause', 'alarm-cancel', 'alarm-creator', 'alarm-machine', 'alarm-frequency', 'alarm-next', 'alarm-last'].includes(id),
      )
  const expected = ['alarm-title', 'alarm-creator', 'alarm-machine', 'alarm-frequency', 'alarm-next', 'alarm-last', 'alarm-pause', 'alarm-cancel']
  expect(order(rowOf(rig, ulid(1)))).toEqual(expected)
  expect(order(rowOf(rig, ulid(2)))).toEqual(expected)
})

test('a failed last run is toned as an error and its state follows the time after a dot', async () => {
  const rig = await opened([
    alarm(1, { lastRun: { state: 'failed', scheduledFor: NOW - 60_000, late: false, skipped: 0 } }),
    alarm(2, { lastRun: { state: 'missed', scheduledFor: NOW - 60_000, late: false, skipped: 0 } }),
    alarm(3, { lastRun: { state: 'delivered', scheduledFor: NOW - 60_000, late: false, skipped: 0 } }),
  ])
  const tone = (n: number): string | null | undefined => rowOf(rig, ulid(n)).querySelector('[data-testid=alarm-last] [data-tone]')?.getAttribute('data-tone')
  expect(tone(1)).toBe('error')
  expect(tone(2)).toBe('warn')
  expect(tone(3)).toBe('ok')
  expect(rowOf(rig, ulid(1)).querySelector('[data-testid=alarm-last]')?.textContent).toContain(` · ${en['alarms.state_failed']}`)
})

test('finished rows carry a state badge that tells failed from delivered and cancelled', async () => {
  const rig = await opened([
    alarm(1, { status: 'done', lastRun: { state: 'delivered', scheduledFor: NOW - 60_000, late: false, skipped: 0 } }),
    alarm(2, { status: 'done', lastRun: { state: 'failed', scheduledFor: NOW - 60_000, late: false, skipped: 0 } }),
    alarm(3, { status: 'done', lastRun: { state: 'missed', scheduledFor: NOW - 60_000, late: false, skipped: 0 } }),
    alarm(4, { status: 'cancelled' }),
    alarm(5),
  ])
  const badge = (n: number): string | undefined => rowOf(rig, ulid(n)).querySelector('[data-testid=alarm-badge]')?.textContent ?? undefined
  expect(badge(1)).toBe(en['alarms.state_delivered'])
  expect(badge(2)).toBe(en['alarms.state_failed'])
  expect(badge(3)).toBe(en['alarms.state_missed'])
  expect(badge(4)).toBe(en['alarms.status_cancelled'])
  expect(badge(5)).toBeUndefined()
})
