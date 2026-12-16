export interface DeliveredAt {
  delivered: string
  tz: string
}

export function deliveredAt(ms: number, timeZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone): DeliveredAt {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZoneName: 'longOffset',
    })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  ) as Partial<Record<Intl.DateTimeFormatPartTypes, string>>
  const part = (type: Intl.DateTimeFormatPartTypes): string => {
    const value = parts[type]
    if (value === undefined) throw new Error(`missing ${type} for ${timeZone}`)
    return value
  }
  const zone = part('timeZoneName')
  const offset = zone === 'GMT' ? '+00:00' : zone.slice(3)
  return { delivered: `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}:${part('second')}${offset}`, tz: timeZone }
}
