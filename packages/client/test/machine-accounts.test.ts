import { expect, test } from 'bun:test'
import { pickAccount } from '../src/control/machine-accounts'
import type { Account } from '../src/control/machine-accounts'

const entry = (over: Partial<Account> & { id: string }): Account => ({ label: over.id, isDefault: false, removable: false, ...over })
const api = entry({ id: 'api1', api: { kind: 'anthropic', models: [{ id: 'm1', label: 'M1' }] } })

test('a logged out default never falls back to an API account', () => {
  const standard = entry({ id: 'default', isDefault: true, loggedOut: true })
  expect(pickAccount([standard, api])).toBe('default')
  expect(pickAccount([standard, api, entry({ id: 'w' })])).toBe('w')
})

test('an API account is not picked as the last used one nor as the only entry', () => {
  expect(pickAccount([entry({ id: 'default', isDefault: true }), { ...api, last: true }])).toBe('default')
  expect(pickAccount([api])).toBeUndefined()
})
