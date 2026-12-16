import { createEventBus, createRecords } from '../../src/index'
import type { EventBus, Records, Store } from '../../src/index'
import type { StoreEnv } from './stores'

export function noop(): void {
  return undefined
}

export async function until(check: () => boolean | Promise<boolean>, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('condition not met in time')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

export async function rejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise
  } catch (e) {
    if (e instanceof Error) return e
    throw new Error('rejected with a non-error', { cause: e })
  }
  throw new Error('expected a rejection')
}

export interface Rig {
  store: Store
  bus: EventBus
  records: Records
  logged: unknown[]
}

export async function rig(env: StoreEnv, retention?: Parameters<StoreEnv['open']>[0]): Promise<Rig> {
  const store = await env.open(retention)
  const logged: unknown[] = []
  const log = () => (e: unknown) => {
    logged.push(e)
  }
  const bus = await createEventBus({ store, clock: env.clock, log })
  const records = createRecords({ store, bus, clock: env.clock })
  return { store, bus, records, logged }
}
