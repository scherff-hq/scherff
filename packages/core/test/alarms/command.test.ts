import { describe, expect, test } from 'bun:test'
import { isAlarmCommand, parseAlarmCommand } from '../../src/alarms/command'

const BAD_COMMAND = { ok: false, code: 'alarm_bad_command' }

describe('parseAlarmCommand', () => {
  test.each([
    ['/alarm in 30m check the build', { kind: 'create', when: { in: '30m' }, prompt: 'check the build', quiet: false }],
    ['/ALARM@scherff_bot every hour --quiet report', { kind: 'create', when: { cron: '0 * * * *' }, prompt: 'report', quiet: true }],
    [
      '/alarm daily 09:00 --title "Sabah özeti" --tz Europe/Berlin summarize',
      { kind: 'create', when: { cron: '0 9 * * *', timezone: 'Europe/Berlin' }, prompt: 'summarize', title: 'Sabah özeti', quiet: false },
    ],
    ['/alarm at 2026-12-15 09:00 x', { kind: 'create', when: { at: '2026-12-15 09:00' }, prompt: 'x', quiet: false }],
    ['/alarm at 2026-12-15T09:00+01:00 x', { kind: 'create', when: { at: '2026-12-15T09:00+01:00' }, prompt: 'x', quiet: false }],
    ['/alarm cron "0 */2 * * *" x', { kind: 'create', when: { cron: '0 */2 * * *' }, prompt: 'x', quiet: false }],
    [
      '/alarm weekly mon 08:00 --new demo --machine mac x',
      { kind: 'create', when: { cron: '0 8 * * 1' }, prompt: 'x', quiet: false, folder: 'demo', machineId: 'mac' },
    ],
    ['/alarm weekdays 09:30 Keep   spacing', { kind: 'create', when: { cron: '30 9 * * 1-5' }, prompt: 'Keep   spacing', quiet: false }],
    ['/alarm list', { kind: 'list' }],
    ['/alarm cancel 2', { kind: 'cancel', ref: { kind: 'number', n: 2 } }],
    ['/alarm pause 01JF', { kind: 'pause', ref: { kind: 'id', prefix: '01JF' } }],
    ['/alarm RESUME 3', { kind: 'resume', ref: { kind: 'number', n: 3 } }],
  ])('%s', (text, expected) => {
    expect(parseAlarmCommand(text)).toEqual(expected as never)
  })

  test.each([
    ['/alarm'],
    ['/alarm in 30m'],
    ['/alarm in 30m --tz Europe/Berlin x'],
    ['/alarm daily 9 x'],
    ['/alarm cancel'],
    ['/alarm --bogus x'],
    ['/alarm in 30m --title'],
    ['/alarm in 30m --title "open x'],
    ['/alarm cron 0 * * * * x'],
    ['/alarm list extra'],
  ])('%s is refused as a bad command', (text) => {
    expect(parseAlarmCommand(text)).toEqual(BAD_COMMAND as never)
  })

  test('every 7m is refused as a bad schedule', () => {
    expect(parseAlarmCommand('/alarm every 7m x')).toEqual({ ok: false, code: 'alarm_bad_schedule' })
  })
})

describe('isAlarmCommand', () => {
  test.each([
    ['/alarm', true],
    ['/alarm list', true],
    ['/Alarm@bot in 1h x', true],
    ['/alarmist', false],
    ['alarm list', false],
  ])('%s', (text, expected) => {
    expect(isAlarmCommand(text)).toBe(expected)
  })
})
