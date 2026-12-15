export { ALARM_LIST_MAX } from '@scherff/protocol/limits'

export const ALARM_RUNS_FOREVER = 'forever'

export const ALARM_LIMIT_KEYS = [
  'lateAfterSeconds',
  'minIntervalMinutes',
  'maxActive',
  'maxActivePerSession',
  'pauseAfterFailures',
  'awaitTimeoutSeconds',
  'reconnectTimeoutSeconds',
  'runsDays',
] as const
