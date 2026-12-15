import { afterEach, expect, test } from 'bun:test'
import { CAPABILITIES, CLAUDE_PROVIDER, dashboardState, machineEntry } from '../support/dashboard-state'
import { waitFor } from '../support/fake-bot'
import { cleanMirrorRigs } from '../support/mirror-rig'
import { wizardRig } from '../support/wizard-rig'

afterEach(cleanMirrorRigs)

const FOLDERS = [{ label: 'app', path: '/w/app' }]
const GEMINI = { id: 'gemini', label: 'Gemini CLI', capabilities: { ...CAPABILITIES, accounts: false, handoff: false, compact: false, terminal: false } }
const account = (id: string) => ({ id, label: id, isDefault: false, removable: true })

const TWO = dashboardState({
  machines: [machineEntry({ favorites: FOLDERS, providers: [CLAUDE_PROVIDER, GEMINI], accounts: { claude: [account('work'), account('home')] } })],
})

const ONLY_GEMINI = dashboardState({ machines: [machineEntry({ favorites: FOLDERS, providers: [GEMINI] })] })

test('two providers ask which one after the folder and a provider without accounts skips the account step', async () => {
  const rig = await wizardRig(TWO)
  await rig.press('➕ New session')
  await rig.press('📁 app')
  expect(rig.buttons()).toEqual(['Claude', 'Gemini CLI', '↩️ Back'])
  await rig.press('Gemini CLI')
  expect(rig.buttons()).toEqual(['↩️ Back'])
  await rig.type('probe')
  expect(rig.core.sent).toEqual([{ type: 'perform', action: { type: 'session.start', machineId: 'box', cwd: '/w/app', provider: 'gemini', name: 'probe' } }])
})

test('choosing the account provider continues with the account step', async () => {
  const rig = await wizardRig(TWO)
  await rig.press('➕ New session')
  await rig.press('📁 app')
  await rig.press('Claude')
  expect(rig.buttons()).toEqual(['Open with work', 'Open with home', '↩️ Back'])
  await rig.press('Open with home')
  await rig.type('-')
  expect(rig.core.sent[0]).toEqual({
    type: 'perform',
    action: { type: 'session.start', machineId: 'box', cwd: '/w/app', provider: 'claude', accountId: 'home' },
  })
})

test('a machine that declares only one provider never asks and sends that provider even when it is not Claude', async () => {
  const rig = await wizardRig(ONLY_GEMINI)
  await rig.press('➕ New session')
  await rig.press('📁 app')
  expect(rig.buttons()).toEqual(['↩️ Back'])
  await rig.type('-')
  expect(rig.core.sent[0]).toEqual({ type: 'perform', action: { type: 'session.start', machineId: 'box', cwd: '/w/app', provider: 'gemini' } })
})

test('resume asks the provider, lists the past sessions of that provider and resumes with it and no account step', async () => {
  const rig = await wizardRig(TWO, (core) => {
    core.pastSessions = [{ sessionId: 'gggggggg-1', cwd: '/w/app', title: 'Gemini talk', mtime: 1 }]
  })
  await rig.press('⏪ Resume')
  await rig.press('📁 app')
  expect(rig.buttons()).toEqual(['Claude', 'Gemini CLI', '↩️ Back'])
  await rig.press('Gemini CLI')
  expect(rig.core.pastCalls[0]).toEqual(['box', '/w/app', undefined, 'gemini'])
  await rig.press('Gemini talk')
  expect(rig.core.sent).toEqual([
    { type: 'perform', action: { type: 'session.resumePast', machineId: 'box', cwd: '/w/app', sessionId: 'gggggggg-1', provider: 'gemini' } },
  ])
  await waitFor(() => rig.bottoms() === 2, 'moved')
})

test('resume with one provider lists its sessions without asking and passes the provider', async () => {
  const rig = await wizardRig(ONLY_GEMINI)
  await rig.press('⏪ Resume')
  await rig.press('📁 app')
  expect(rig.core.pastCalls[0]).toEqual(['box', '/w/app', undefined, 'gemini'])
})
