import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, fireEvent } from '@testing-library/react'
import { en, setUiLocale, tr } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { must } from '../list/support'
import { controlRig, dashboard, flush } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

type Panel = NonNullable<DashboardState['memory']>
type Status = NonNullable<DashboardState['machines'][number]['memory']>

const SETTINGS = {
  rollover: { on: true, thresholdTokens: 200000, subagentThresholdTokens: 300000, helloTimeoutMs: 90000 },
  source: { kind: 'hub' as const },
  rules: true,
  jobs: true,
  skills: true,
}

function panel(extra: Partial<Panel> = {}): Panel {
  return { saved: null, defaults: SETTINGS, prompt: false, hubGit: true, hubCopy: false, hubRetired: false, ...extra }
}

function status(extra: Partial<Status> = {}): Status {
  return {
    state: 'synced',
    folder: '/home/me/.claude',
    conflictPaths: [],
    secretPaths: [],
    missingShared: [],
    blockedPaths: [],
    blockers: [],
    skillBlockers: [],
    ...extra,
  }
}

function withMemory(memory: Panel, reports: Record<string, Status> = {}): DashboardState {
  const base = dashboard({ memory })
  return { ...base, machines: base.machines.map((machine) => (reports[machine.id] === undefined ? machine : { ...machine, memory: reports[machine.id] })) }
}

async function opened(memory: Panel, reports: Record<string, Status> = {}, locale: 'en' | 'tr' = 'en'): Promise<ControlRig> {
  const rig = await controlRig({ dashboard: withMemory(memory, reports), locale })
  await rig.show('memory')
  return rig
}

function type(rig: ControlRig, id: string, text: string): void {
  act(() => {
    fireEvent.change(rig.one(id), { target: { value: text } })
  })
}

const value = (rig: ControlRig, id: string): string => (rig.one(id) as HTMLInputElement).value
const selected = (rig: ControlRig, id: string): string | null => rig.one(id).getAttribute('data-on')

test('the santral shows no memory card when the hub sent no memory block', async () => {
  const rig = await controlRig({ open: true })
  expect(rig.all('santral-card').some((card) => card.getAttribute('data-view') === 'memory')).toBe(false)
})

test('an unset hub opens the memory screen once with the defaults and nothing is saved until Save', async () => {
  const rig = await controlRig({ dashboard: withMemory(panel({ prompt: true })), open: false })
  await flush()
  expect(rig.all('santral').length).toBe(1)
  expect(rig.all('memory').length).toBe(1)
  expect(rig.intents()).toEqual([{ type: 'memory.later' }])
  expect(value(rig, 'memory-threshold')).toBe('200000')
  expect(value(rig, 'memory-subagent-threshold')).toBe('300000')
  expect(value(rig, 'memory-hello-timeout')).toBe('90000')
  expect(selected(rig, 'memory-source-hub')).toBe('true')
  expect(rig.text('memory-unset')).toBe(en['memory.unset_note'])
  expect(rig.intents().some((intent) => (intent as { type: string }).type === 'memory.save')).toBe(false)
})

test('a saved hub shows the saved values and no unset note', async () => {
  const saved = { ...SETTINGS, rollover: { ...SETTINGS.rollover, on: false, thresholdTokens: 123 }, source: { kind: 'off' as const } }
  const rig = await opened(panel({ saved }))
  expect(rig.text('memory-handoff')).toContain(en['memory.handoff_off'])
  expect(rig.all('memory-threshold').length).toBe(0)
  expect(selected(rig, 'memory-source-off')).toBe('true')
  expect(rig.all('memory-unset').length).toBe(0)
})

test('the on and off settings use the same control as the other santral settings and rules sit apart from the source choice', async () => {
  const rig = await opened(panel())
  expect(rig.one('memory-handoff').getAttribute('data-kind')).toBe('memory-handoff')
  expect(rig.one('memory-rules').getAttribute('data-kind')).toBe('memory-rules')
  expect(rig.one('memory-handoff').querySelector('[data-testid=choice-dot]')).toBeNull()
  expect(rig.one('memory-rules').querySelector('[data-testid=choice-dot]')).toBeNull()
  expect(rig.text('memory-rules')).toContain(en['memory.rules_on'])
  rig.press('memory-rules')
  await flush()
  expect(rig.text('memory-rules')).toContain(en['memory.rules_off'])
  expect(rig.text('memory-rules')).toContain(en['memory.turn_on'])
})

test('the job cards setting sits under the rules setting and travels with the save', async () => {
  const rig = await opened(panel())
  expect(rig.one('memory-jobs').getAttribute('data-kind')).toBe('memory-jobs')
  expect(rig.text('memory-jobs')).toContain(en['memory.jobs_on'])
  rig.press('memory-jobs')
  await flush()
  expect(rig.text('memory-jobs')).toContain(en['memory.jobs_off'])
  rig.press('memory-save')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'memory.save', settings: { ...SETTINGS, jobs: false } }])
})

test('the job cards setting is disabled while the memory rules are off and works again when they are on', async () => {
  const rig = await opened(panel())
  expect(rig.one('memory-jobs').getAttribute('aria-disabled')).not.toBe('true')
  rig.press('memory-rules')
  await flush()
  expect(rig.one('memory-jobs').getAttribute('aria-disabled')).toBe('true')
  expect(rig.text('memory-jobs')).toContain(en['memory.jobs_on'])
  expect(rig.text('memory')).toContain(en['memory.jobs_hint'])
  rig.press('memory-jobs')
  await flush()
  expect(rig.text('memory-jobs')).toContain(en['memory.jobs_on'])
  rig.press('memory-rules')
  await flush()
  expect(rig.one('memory-jobs').getAttribute('aria-disabled')).not.toBe('true')
})

test('the job cards setting is shown in Turkish', async () => {
  const rig = await opened(panel(), {}, 'tr')
  expect(rig.text('memory-jobs')).toContain(tr['memory.jobs_on'])
})

test('the skills setting travels with the save', async () => {
  const rig = await opened(panel())
  expect(rig.one('memory-skills').getAttribute('data-kind')).toBe('memory-skills')
  expect(rig.text('memory-skills')).toContain(en['memory.skills_on'])
  rig.press('memory-skills')
  await flush()
  expect(rig.text('memory-skills')).toContain(en['memory.skills_off'])
  rig.press('memory-save')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'memory.save', settings: { ...SETTINGS, skills: false } }])
})

test('the skills setting is shown in Turkish', async () => {
  const rig = await opened(panel(), {}, 'tr')
  expect(rig.text('memory-skills')).toContain(tr['memory.skills_on'])
})

test('the skills setting is disabled while memory is off and works again when a source is chosen', async () => {
  const rig = await opened(panel({ saved: { ...SETTINGS, source: { kind: 'off' } } }))
  expect(rig.one('memory-skills').getAttribute('aria-disabled')).toBe('true')
  expect(rig.text('memory')).toContain(en['memory.skills_hint'])
  rig.press('memory-source-hub')
  await flush()
  expect(rig.one('memory-skills').getAttribute('aria-disabled')).not.toBe('true')
})

test('a skill blocker names the skill and its size and offers move and link for the agents folder', async () => {
  const blocker = { provider: 'agents' as const, accountId: 'default', entry: 'alpha', kind: 'dir' as const, files: 3, bytes: 2048 }
  const rig = await opened(panel({ saved: SETTINGS }), { m1: status({ skillBlockers: [blocker] }) })
  const text = must(must(rig.by('memory-machine', 'id', 'm1')).querySelector<HTMLElement>('[data-testid=memory-blocker]')).textContent
  expect(text).toBe(
    en['memory.blocker_skill_dir']
      .replace(/\{entry\}/g, 'alpha')
      .replace('{files}', '3')
      .replace('{size}', '2.0 KB') + en['memory.move_link'],
  )
  rig.press('memory-move-link')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'memory.moveLink', machineId: 'm1', provider: 'agents', accountId: 'default', entry: 'alpha' }])
})

test('a machine with its own Codex instructions says so and offers move and link', async () => {
  const blocker = { provider: 'codex' as const, accountId: 'default', entry: 'AGENTS.md', kind: 'file' as const, files: 1, bytes: 2048 }
  const rig = await opened(panel({ saved: SETTINGS }), { m1: status({ blockers: [blocker] }) })
  expect(rig.text('memory-blocker')).toBe(en['memory.blocker_codex'].replace('{size}', '2.0 KB') + en['memory.move_link'])
  rig.press('memory-move-link')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'memory.moveLink', machineId: 'm1', provider: 'codex', accountId: 'default', entry: 'AGENTS.md' }])
})

test('a skill link blocker offers no move button', async () => {
  const blocker = { provider: 'agents' as const, accountId: 'default', entry: 'alpha', kind: 'link' as const, files: 0, bytes: 0, target: '/x/alpha' }
  const rig = await opened(panel({ saved: SETTINGS }), { m1: status({ skillBlockers: [blocker] }) })
  expect(rig.text('memory-link-next')).toBe(en['memory.blocker_link_next'])
  expect(rig.all('memory-move-link').length).toBe(0)
})

test('turning handoff off hides the number fields and keeps their values for the save', async () => {
  const rig = await opened(panel())
  rig.press('memory-handoff')
  await flush()
  expect(rig.all('memory-threshold').length).toBe(0)
  rig.press('memory-save')
  await flush()
  expect(rig.intents()).toEqual([
    {
      type: 'memory.save',
      settings: { rollover: { ...SETTINGS.rollover, on: false }, source: { kind: 'hub' }, rules: true, jobs: true, skills: true },
    },
  ])
})

test('the card summary follows the saved source', async () => {
  const rig = await controlRig({ dashboard: withMemory(panel({ saved: { ...SETTINGS, source: { kind: 'git', url: 'git@x:y.git' } } })) })
  const card = must(rig.all('santral-card').find((node) => node.getAttribute('data-view') === 'memory'))
  expect(card.textContent).toContain(en['memory.summary_git'])
})

test('saving sends the whole block', async () => {
  const rig = await opened(panel())
  type(rig, 'memory-threshold', '250000')
  rig.press('memory-source-git')
  type(rig, 'memory-url', ' git@example.test:me/memory.git ')
  rig.press('memory-rules')
  rig.press('memory-save')
  await flush()
  expect(rig.intents()).toEqual([
    {
      type: 'memory.save',
      settings: {
        rollover: { on: true, thresholdTokens: 250000, subagentThresholdTokens: 300000, helloTimeoutMs: 90000 },
        source: { kind: 'git', url: 'git@example.test:me/memory.git' },
        rules: false,
        jobs: true,
        skills: true,
      },
    },
  ])
})

test('an invalid threshold shows the field error and sends nothing', async () => {
  const rig = await opened(panel())
  type(rig, 'memory-hello-timeout', '0')
  rig.press('memory-save')
  await flush()
  expect(rig.text('memory-error')).toBe(en['memory.invalid'].replace('{field}', en['memory.hello_timeout']))
  expect(rig.intents()).toEqual([])
  rig.press('memory-source-git')
  type(rig, 'memory-hello-timeout', '5')
  rig.press('memory-save')
  await flush()
  expect(rig.text('memory-error')).toBe(en['memory.invalid_url'])
  expect(rig.intents()).toEqual([])
})

test('the hub option is disabled with the reason when the hub has no git', async () => {
  const rig = await opened(panel({ hubGit: false, saved: { ...SETTINGS, source: { kind: 'off' } } }))
  expect(rig.view.queryByText(en['memory.source_hub_disabled'])).not.toBeNull()
  rig.press('memory-source-hub')
  expect(selected(rig, 'memory-source-hub')).toBe('false')
  expect(selected(rig, 'memory-source-off')).toBe('true')
})

test('a blocker names the machine, account, entry, file count and size and offers move and link', async () => {
  const blocker = { provider: 'claude' as const, accountId: 'a2', entry: 'skills', kind: 'dir' as const, files: 2, bytes: 2048 }
  const rig = await opened(panel({ saved: SETTINGS }), { m1: status({ state: 'blocked', blockers: [blocker] }) })
  const row = must(rig.by('memory-machine', 'id', 'm1'))
  expect(row.textContent).toContain('mac')
  const text = must(row.querySelector<HTMLElement>('[data-testid=memory-blocker]')).textContent
  expect(text).toContain('work@x')
  expect(text).toContain('skills')
  expect(text).toContain('2 files')
  expect(text).toContain('2.0 KB')
  rig.press('memory-move-link')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'memory.moveLink', machineId: 'm1', provider: 'claude', accountId: 'a2', entry: 'skills' }])
})

test('a conflict, missing shared paths and secrets are shown with their actions', async () => {
  const rig = await opened(panel({ saved: SETTINGS }), {
    m1: status({ state: 'conflict', conflictPaths: ['CLAUDE.md'], secretPaths: ['runbooks/key.md'], missingShared: ['skills/', 'agents/'], access: false }),
  })
  const row = must(rig.by('memory-machine', 'id', 'm1'))
  expect(row.textContent).toContain(en['memory.state_conflict'])
  expect(rig.text('memory-conflict')).toContain(en['memory.conflict_help'])
  expect(rig.text('memory-conflict-files')).toBe(en['memory.files'].replace('{paths}', 'CLAUDE.md'))
  expect(rig.text('memory-conflict')).not.toContain('sync. CLAUDE.md')
  expect(rig.text('memory-secrets')).toBe(en['memory.secrets'].replace('{paths}', 'runbooks/key.md'))
  expect(rig.text('memory-missing')).toBe(en['memory.missing_shared'].replace('{paths}', 'skills/, agents/'))
  expect(rig.text('memory-access')).toBe(en['memory.access_no'])
  rig.press('memory-widen')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'memory.widen', machineId: 'm1' }])
})

test('a link blocker explains what to do and offers no move button', async () => {
  const blocker = { provider: 'claude' as const, accountId: 'a2', entry: 'skills', kind: 'link' as const, files: 0, bytes: 0, target: '/x/skills' }
  const rig = await opened(panel({ saved: SETTINGS }), { m1: status({ state: 'blocked', blockers: [blocker] }) })
  expect(rig.text('memory-link-next')).toBe(en['memory.blocker_link_next'])
  expect(rig.all('memory-move-link').length).toBe(0)
})

test('a blocked machine lists the files that stopped it', async () => {
  const rig = await opened(panel({ saved: SETTINGS }), {
    m1: status({ state: 'blocked', reason: 'unshared_files', blockedPaths: ['settings.json'] }),
  })
  expect(rig.text('memory-blocked-files')).toBe(en['memory.files'].replace('{paths}', 'settings.json'))
  expect(must(rig.by('memory-machine', 'id', 'm1')).textContent).toContain(en['memory.unshared_files'])
})

test('the blocked badge names the actual block reason in both languages', async () => {
  const reasons = ['other_remote', 'unrelated_history', 'not_a_folder', 'foreign_staged', 'unshared_history', 'unshared_files', 'path_clash'] as const
  for (const locale of ['en', 'tr'] as const) {
    const texts = locale === 'en' ? en : tr
    for (const reason of reasons) {
      const rig = await opened(panel({ saved: SETTINGS }), { m1: status({ state: 'blocked', reason }) }, locale)
      expect(rig.text('memory-state')).toBe(texts[`memory.blocked_${reason}`])
      expect(rig.text('memory-state')).not.toBe(texts['memory.state_blocked'])
      cleanup()
    }
  }
  const plain = await opened(panel({ saved: SETTINGS }), { m1: status({ state: 'blocked' }) })
  expect(plain.text('memory-state')).toBe(en['memory.state_blocked'])
})

test('a retired hub copy cannot be picked again and an unset panel without git starts on off', async () => {
  const retired = await opened(panel({ saved: { ...SETTINGS, source: { kind: 'git', url: 'git@x:y.git' } }, hubRetired: true }))
  retired.press('memory-source-hub')
  expect(selected(retired, 'memory-source-hub')).toBe('false')
  cleanup()
  const nogit = await opened(panel({ hubGit: false }))
  expect(selected(nogit, 'memory-source-off')).toBe('true')
})

test('removing the retired hub copy asks first and sends confirm only after the answer', async () => {
  const rig = await opened(panel({ saved: { ...SETTINGS, source: { kind: 'git', url: 'git@x:y.git' } }, hubRetired: true, hubCopy: true }))
  expect(rig.text('memory-hub-copy')).toContain(en['memory.hub_retired'])
  rig.answers.confirm = false
  rig.press('memory-remove-copy')
  await flush()
  expect(rig.confirms).toEqual([en['memory.remove_confirm']])
  expect(rig.intents()).toEqual([])
  rig.answers.confirm = true
  rig.press('memory-remove-copy')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'memory.removeHubCopy', confirm: true }])
})

test('turkish texts are used when the locale is tr', async () => {
  const rig = await opened(panel({ saved: SETTINGS }), { m1: status({ state: 'conflict' }) }, 'tr')
  expect(tr['memory.state_conflict']).toBe('Hafızada çakışma var')
  expect(must(rig.by('memory-machine', 'id', 'm1')).textContent).toContain('Hafızada çakışma var')
  expect(rig.text('santral-title')).toBe(tr['memory.title'])
})

test('an unreachable machine says why, in English and Turkish', async () => {
  const keyless = status({ state: 'unreachable', access: false, unreachable: { kind: 'no_ssh_key', user: 'ali' } })
  const rig = await opened(panel({ saved: SETTINGS }), { m1: keyless })
  expect(rig.text('memory-unreachable')).toBe(en['memory.unreachable_no_ssh_key'].replace('{user}', 'ali'))
  cleanup()
  const other = status({ state: 'unreachable', unreachable: { kind: 'other', user: 'ali', detail: 'fatal: boom' } })
  const turkish = await opened(panel({ saved: SETTINGS }), { m1: other }, 'tr')
  expect(turkish.text('memory-unreachable')).toBe(tr['memory.unreachable_other'].replace('{user}', 'ali').replace('{detail}', 'fatal: boom'))
  cleanup()
  const plain = await opened(panel({ saved: SETTINGS }), { m1: status({ state: 'unreachable' }) })
  expect(plain.all('memory-unreachable').length).toBe(0)
})
