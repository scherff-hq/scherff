import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, fireEvent } from '@testing-library/react'
import { en, setUiLocale } from '@scherff/client'
import { must } from '../list/support'
import { controlRig, dashboard, flush } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const ID = '0a1b2c3d'
const OFF = { auto: false, jev: false, ask: true }

const opened = (checks: typeof OFF | undefined, ready = true) =>
  controlRig({
    dashboard: dashboard({
      guard: { ready },
      connections: [{ id: ID, kind: 'gemini', label: 'Gemini 1', off: [], ...(checks === undefined ? {} : { checks }) }],
    }),
    section: 'quota',
  })

type Rig = Awaited<ReturnType<typeof opened>>
const names = (rig: Rig) => rig.all('check').map((node) => [node.getAttribute('data-check'), node.getAttribute('aria-checked')])
const check = (rig: Rig, name: string) => must(rig.by('check', 'check', name))

test('a connection without checks shows no switches', async () => {
  const rig = await opened(undefined)
  expect(rig.all('check')).toEqual([])
})

test('both start off, and one press switches one on', async () => {
  const rig = await opened(OFF)
  expect(names(rig)).toEqual([
    ['auto', 'false'],
    ['jev', 'false'],
  ])
  expect(rig.all('check-about')).toEqual([])
  rig.press(check(rig, 'auto'))
  await flush()
  rig.press(check(rig, 'jev'))
  await flush()
  expect(rig.intents()).toEqual([
    { type: 'connection.setCheck', id: ID, check: 'auto', on: true },
    { type: 'connection.setCheck', id: ID, check: 'jev', on: true },
  ])
})

test('once one is on, the rest can be asked or blocked, and the text says which', async () => {
  const rig = await opened({ ...OFF, auto: true })
  expect(names(rig).at(-1)).toEqual(['ask', 'true'])
  expect(rig.text('check-about')).toBe(en['guard.about_auto'])
  rig.press(check(rig, 'ask'))
  await flush()
  expect(rig.intents()).toEqual([{ type: 'connection.setCheck', id: ID, check: 'ask', on: false }])
  cleanup()
  expect((await opened({ auto: true, jev: true, ask: true })).text('check-about')).toBe(en['guard.about_both'])
  cleanup()
  expect((await opened({ auto: false, jev: true, ask: false })).text('check-about')).toBe(en['guard.about_block'])
})

test('without a key Jev shows as off and asks for the key first, then switches on', async () => {
  const rig = await opened({ ...OFF, jev: true }, false)
  expect(names(rig)).toEqual([
    ['auto', 'false'],
    ['jev', 'false'],
  ])
  expect(rig.all('guard')).toEqual([])
  rig.press(check(rig, 'jev'))
  await flush()
  expect(rig.intents()).toEqual([])
  act(() => {
    fireEvent.change(rig.one('guard-key'), { target: { value: ' secret-1 ' } })
  })
  rig.press('guard-save')
  await flush()
  expect(rig.intents()).toEqual([
    { type: 'guard.save', key: 'secret-1' },
    { type: 'connection.setCheck', id: ID, check: 'jev', on: true },
  ])
})
