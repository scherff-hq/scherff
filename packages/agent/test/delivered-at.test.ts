import { describe, expect, test } from 'bun:test'
import { deliveredAt } from '../src/index'

const MOMENT = Date.UTC(2026, 11, 15, 15, 6, 12)

describe('deliveredAt', () => {
  test('formats the moment in the given zone with its offset', () => {
    expect(deliveredAt(MOMENT, 'Europe/Istanbul')).toEqual({ delivered: '2026-12-15T18:06:12+03:00', tz: 'Europe/Istanbul' })
    expect(deliveredAt(MOMENT, 'UTC')).toEqual({ delivered: '2026-12-15T15:06:12+00:00', tz: 'UTC' })
    expect(deliveredAt(MOMENT, 'America/New_York')).toEqual({ delivered: '2026-12-15T10:06:12-05:00', tz: 'America/New_York' })
  })

  test('follows daylight saving and half-hour zones', () => {
    expect(deliveredAt(Date.UTC(2026, 6, 1, 12, 0, 0), 'Europe/Berlin').delivered).toBe('2026-07-01T14:00:00+02:00')
    expect(deliveredAt(MOMENT, 'Asia/Kolkata').delivered).toBe('2026-12-15T20:36:12+05:30')
  })

  test('handles quarter-hour and negative half-hour zones', () => {
    expect(deliveredAt(MOMENT, 'Asia/Kathmandu').delivered).toBe('2026-12-15T20:51:12+05:45')
    expect(deliveredAt(MOMENT, 'America/St_Johns').delivered).toBe('2026-12-15T11:36:12-03:30')
  })

  test('steps across both Berlin daylight saving edges', () => {
    const berlin = (iso: string) => deliveredAt(Date.parse(iso), 'Europe/Berlin').delivered
    expect(berlin('2026-03-29T00:59:59Z')).toBe('2026-03-29T01:59:59+01:00')
    expect(berlin('2026-03-29T01:00:00Z')).toBe('2026-03-29T03:00:00+02:00')
    expect(berlin('2026-10-25T00:30:00Z')).toBe('2026-10-25T02:30:00+02:00')
    expect(berlin('2026-10-25T01:30:00Z')).toBe('2026-10-25T02:30:00+01:00')
  })

  test('writes midnight as 00', () => {
    expect(deliveredAt(Date.UTC(2026, 11, 15, 21, 0, 0), 'Europe/Istanbul').delivered).toBe('2026-12-16T00:00:00+03:00')
  })

  test('rolls the date over at local midnight', () => {
    expect(deliveredAt(Date.UTC(2026, 11, 15, 22, 30, 0), 'Europe/Istanbul').delivered).toBe('2026-12-16T01:30:00+03:00')
  })

  test('uses the machine zone when none is given', () => {
    const { delivered, tz } = deliveredAt(MOMENT)
    expect(delivered).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/)
    expect(tz).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
  })
})
