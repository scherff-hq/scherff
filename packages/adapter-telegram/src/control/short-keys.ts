import { createHash } from 'node:crypto'
import { actionSchema } from '@scherff/sdk'
import type { Action, AdapterKv } from '@scherff/sdk'
import { z } from 'zod'
import type { Keyboard } from '../bot/api'
import type { DashButton } from './render'

const KV_KEY = 'dashboard-keys'
const PREFIX = 'd:'
const KEY_LENGTH = 12
const MEMORY_LIMIT = 2000

const storedSchema = z.record(z.string(), z.unknown())

export interface ShortKeys {
  keyboard(rows: DashButton[][]): Keyboard
  save(): Promise<void>
  resolve(key: string): Promise<Action | undefined>
}

function keyOf(action: Action): string {
  return createHash('sha256').update(JSON.stringify(action)).digest('base64url').slice(0, KEY_LENGTH)
}

export function createShortKeys(kv: AdapterKv): ShortKeys {
  const known = new Map<string, Action>()
  let current = new Map<string, Action>()

  function entry(button: DashButton): Keyboard[number][number] | undefined {
    if (button.data !== undefined) return { text: button.text, data: button.data }
    if (button.action === undefined) return undefined
    const key = keyOf(button.action)
    current.set(key, button.action)
    known.set(key, button.action)
    return { text: button.text, data: `${PREFIX}${key}` }
  }

  return {
    keyboard(rows) {
      current = new Map()
      if (known.size > MEMORY_LIMIT) known.clear()
      return rows.map((row) => row.flatMap((button) => entry(button) ?? []))
    },
    async save() {
      await kv.put(KV_KEY, Object.fromEntries(current))
    },
    async resolve(key) {
      const remembered = known.get(key)
      if (remembered !== undefined) return remembered
      const stored = storedSchema.safeParse(await kv.get(KV_KEY))
      if (!stored.success) return undefined
      const parsed = actionSchema.safeParse(stored.data[key])
      return parsed.success ? parsed.data : undefined
    },
  }
}
