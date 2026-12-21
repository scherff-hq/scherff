import { expect, test } from 'bun:test'
import { accountsOf } from '../../src/control/wizards/accounts'
import type { Machine } from '../../src/control/wizards/accounts'

const entry = (id: string, over: Record<string, unknown> = {}) => ({ id, label: id, isDefault: false, removable: false, ...over })

const machine = (accounts: ReturnType<typeof entry>[]): Machine =>
  ({
    id: 'mac',
    name: 'Mac',
    online: true,
    favorites: [],
    accounts: { claude: accounts },
    providers: [{ id: 'claude', label: 'Claude', capabilities: { accounts: true } }],
  }) as unknown as Machine

const api = entry('api1', { api: { kind: 'anthropic', models: [] }, last: true })

test('an API account is never chosen without the user naming it', () => {
  expect(accountsOf(machine([entry('default', { isDefault: true }), api]), 'claude').chosen).toBeUndefined()
  expect(accountsOf(machine([api]), 'claude').chosen).toBeUndefined()
  expect(accountsOf(machine([entry('default', { isDefault: true }), api]), 'claude', 'api1').chosen?.id).toBe('api1')
})
