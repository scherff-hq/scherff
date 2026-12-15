import type { Screen } from './session'
import { ctrlScreens } from './screens-ctrl'
import { flowScreens } from './screens-flow'
import { listScreens } from './screens-list'
import { readScreens } from './screens-read'
import { setScreens } from './screens-set'
import { shellScreens } from './screens-shell'
import { termScreens } from './screens-term'
import { viewScreens } from './screens-view'
import { writeScreens } from './screens-write'

export function allScreens(): Screen[] {
  return [...shellScreens, ...listScreens, ...readScreens, ...writeScreens, ...viewScreens, ...termScreens, ...ctrlScreens, ...flowScreens, ...setScreens]
}
