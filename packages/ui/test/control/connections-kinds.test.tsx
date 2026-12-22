import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { en, setUiLocale } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { must } from '../list/support'
import { controlRig, dashboard, machines } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

type Machine = DashboardState['machines'][number]

const ID = '0a1b2c3d'

function board(kind: string, patch: Partial<Machine>[]): DashboardState {
  const [first, second] = machines() as [Machine, Machine]
  return dashboard({
    connections: [{ id: ID, kind, label: 'Other', off: [] }],
    machines: [
      { ...first, hubConnections: true, ...patch[0] },
      { ...second, hubConnections: true, ...patch[1] },
    ],
  })
}

const chipOf = (rig: Awaited<ReturnType<typeof controlRig>>, machine: string) => must(rig.by('connection-machine', 'id', machine))

test('kind labels: gemini, openai and an unknown kind under its own name', async () => {
  for (const [kind, label] of [
    ['gemini', en['models.kind_gemini']],
    ['openai', en['models.kind_openai']],
    ['mystery', 'mystery'],
  ] as const) {
    const rig = await controlRig({ dashboard: board(kind, [{ connectionKinds: ['anthropic', 'gemini', 'openai'] }, {}]), section: 'quota' })
    expect(must(rig.all('connection-kind')[0]).textContent).toBe(label)
    cleanup()
  }
})

test('a machine that does not list the kind shows update the agent, one that lists it toggles', async () => {
  const rig = await controlRig({
    dashboard: board('gemini', [{ connectionKinds: ['anthropic', 'gemini'] }, { connectionKinds: ['anthropic'] }]),
    section: 'quota',
  })
  expect(chipOf(rig, 'm1').getAttribute('data-stale')).toBe('false')
  expect(chipOf(rig, 'm2').getAttribute('data-stale')).toBe('true')
  expect(chipOf(rig, 'm2').textContent).toContain(en['models.update_agent'])
})

test('a machine without a kind list supports only claude connections', async () => {
  const claude = await controlRig({ dashboard: board('anthropic', [{}, {}]), section: 'quota' })
  expect(chipOf(claude, 'm1').getAttribute('data-stale')).toBe('false')
  cleanup()
  const other = await controlRig({ dashboard: board('openai', [{}, {}]), section: 'quota' })
  expect(chipOf(other, 'm1').getAttribute('data-stale')).toBe('true')
})

test('no install button is drawn, even for a machine that lists something installable', async () => {
  for (const kind of ['anthropic', 'gemini', 'openai']) {
    const rig = await controlRig({
      dashboard: board(kind, [{ connectionKinds: [kind], installable: [{ id: 'gemini', label: 'Gemini' }] }, {}]),
      section: 'quota',
    })
    expect(rig.all('connection-install').length).toBe(0)
    cleanup()
  }
})
