import { afterEach, expect, test } from 'bun:test'
import { cleanup, fireEvent } from '@testing-library/react'
import { dashboard, controlRig, machines } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  if (typeof window !== 'undefined') window.localStorage.removeItem('scherff.collapsed.quota')
})

function toggleOf(rig: ControlRig, id: string): HTMLElement {
  const found = rig.by('machine', 'id', id)?.querySelector<HTMLElement>('[data-testid=machine-toggle]')
  if (found === null || found === undefined) throw new Error(`no toggle on ${id}`)
  return found
}

test('pressing a machine hides and shows only its own quota cards', async () => {
  const rig = await controlRig({ section: 'quota' })
  expect(toggleOf(rig, 'm1').getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(toggleOf(rig, 'm1'))
  expect(toggleOf(rig, 'm1').getAttribute('aria-expanded')).toBe('false')
  expect(rig.by('account', 'id', 'a2')).toBeUndefined()
  expect(rig.by('account', 'id', 'b1')).toBeDefined()
  fireEvent.click(toggleOf(rig, 'm1'))
  expect(rig.by('account', 'id', 'a2')).toBeDefined()
})

test('a closed machine is still closed when the screen opens again', async () => {
  const rig = await controlRig({ section: 'quota' })
  fireEvent.click(toggleOf(rig, 'm1'))
  cleanup()
  const again = await controlRig({ section: 'quota' })
  expect(toggleOf(again, 'm1').getAttribute('aria-expanded')).toBe('false')
  expect(again.by('account', 'id', 'a2')).toBeUndefined()
})

test('a machine without subscription accounts has nothing to fold', async () => {
  const bare = machines().map((machine) => (machine.id === 'm1' ? { ...machine, accounts: {} } : machine))
  const rig = await controlRig({ section: 'quota', dashboard: dashboard({ machines: bare }) })
  expect(rig.by('machine', 'id', 'm1')?.querySelector('[data-testid=machine-toggle]')).toBeNull()
})
