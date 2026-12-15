import { afterEach, expect, test } from 'bun:test'
import { t } from '@scherff/sdk'
import { conversation, ulid } from '@scherff/sdk/testing'
import { dashboardState, machineEntry, sessionEntry } from '../support/dashboard-state'
import { waitFor } from '../support/fake-bot'
import { cleanMirrorRigs } from '../support/mirror-rig'
import { anyKey, tap } from '../support/inbound-rig'
import { CONTROL_THREAD, wizardRig } from '../support/wizard-rig'

afterEach(cleanMirrorRigs)

const FOLDERS = [
  { label: 'app', path: '/w/app' },
  { label: 'lib', path: '/w/lib' },
]

const SINGLE = dashboardState({ machines: [machineEntry({ favorites: FOLDERS })] })

function account(id: string, extra: Record<string, unknown> = {}) {
  return { id, label: id, isDefault: false, removable: true, ...extra }
}

test('a new session on a single machine goes folder, name, session.start', async () => {
  const rig = await wizardRig(SINGLE)
  await rig.press('➕ New session')
  expect(rig.buttons()).toEqual(['📁 app', '📁 lib', '↩️ Back'])
  await rig.press('📁 app')
  expect(rig.buttons()).toEqual(['↩️ Back'])
  await rig.type('my feature')
  expect(rig.core.sent).toEqual([
    { type: 'perform', action: { type: 'session.start', machineId: 'box', cwd: '/w/app', provider: 'claude', name: 'my feature' } },
  ])
  await waitFor(() => rig.bottoms() === 2, 'dashboard moved to the bottom')
})

test('the picker, the prompt and the typed answer are deleted when the flow ends', async () => {
  const rig = await wizardRig(SINGLE)
  await rig.press('➕ New session')
  await rig.press('📁 app')
  await rig.type('x')
  await waitFor(() => rig.bottoms() === 2, 'moved')
  const typed = rig.bot.of('deleteMessage').map((call) => call.params.message_id)
  expect(typed).toContain(1002)
  expect(rig.deleted().length).toBe(3)
  expect(rig.core.rigged.store.get('control')).toMatchObject({ messageId: 1003 })
})

test('a dash means no name', async () => {
  const rig = await wizardRig(SINGLE)
  await rig.press('➕ New session')
  await rig.press('📁 lib')
  await rig.type('-')
  expect(rig.core.sent).toEqual([{ type: 'perform', action: { type: 'session.start', machineId: 'box', cwd: '/w/lib', provider: 'claude' } }])
})

test('the name prompt times out after 60 seconds and starts without a name, then the prompt is gone', async () => {
  const rig = await wizardRig(SINGLE)
  await rig.press('➕ New session')
  await rig.press('📁 app')
  await waitFor(() => rig.sleeper.asked.includes(60_000), 'timer armed')
  expect(rig.core.sent).toEqual([])
  rig.sleeper.release()
  await waitFor(() => rig.core.sent.length === 1, 'started')
  expect(rig.core.sent[0]).toEqual({ type: 'perform', action: { type: 'session.start', machineId: 'box', cwd: '/w/app', provider: 'claude' } })
  await waitFor(() => rig.bottoms() === 2, 'moved')
  await rig.type('late')
  expect(rig.core.sent.filter((intent) => intent.type === 'perform')).toHaveLength(1)
})

test('text outside a pending prompt goes to core and only moves the dashboard to the bottom', async () => {
  const rig = await wizardRig(SINGLE)
  await rig.type('hello')
  await waitFor(() => rig.bottoms() === 2, 'moved')
  expect(rig.core.sent).toEqual([{ type: 'userMessage', clientKey: anyKey, conversationId: rig.controlId, text: 'hello' }])
})

test('the machine picker only appears with more than one online machine', async () => {
  const offline = dashboardState({ machines: [machineEntry({ favorites: FOLDERS }), machineEntry({ id: 'lab', name: 'Lab', online: false })] })
  const one = await wizardRig(offline)
  await one.press('➕ New session')
  expect(one.buttons()).toContain('📁 app')
  await cleanMirrorRigs()
  const two = await wizardRig(
    dashboardState({ machines: [machineEntry({ favorites: FOLDERS }), machineEntry({ id: 'lab', name: 'Lab', favorites: [{ label: 'site', path: '/s' }] })] }),
  )
  await two.press('➕ New session')
  expect(two.buttons()).toEqual(['🖥 Box', '🖥 Lab', '↩️ Back'])
  await two.press('🖥 Lab')
  expect(two.buttons()).toEqual(['📁 site', '↩️ Back'])
  await two.press('📁 site')
  await two.type('-')
  expect(two.core.sent[0]).toEqual({ type: 'perform', action: { type: 'session.start', machineId: 'lab', cwd: '/s', provider: 'claude' } })
})

test('several accounts without a last one ask which account, then the name', async () => {
  const state = dashboardState({ machines: [machineEntry({ favorites: FOLDERS, accounts: { claude: [account('work'), account('home')] } })] })
  const rig = await wizardRig(state)
  await rig.press('➕ New session')
  await rig.press('📁 app')
  expect(rig.buttons()).toEqual(['Open with work', 'Open with home', '↩️ Back'])
  await rig.press('Open with home')
  await rig.type('n')
  expect(rig.core.sent[0]).toEqual({
    type: 'perform',
    action: { type: 'session.start', machineId: 'box', cwd: '/w/app', provider: 'claude', accountId: 'home', name: 'n' },
  })
})

test('a last used account is taken without asking and can be changed at the name prompt', async () => {
  const state = dashboardState({
    machines: [machineEntry({ favorites: FOLDERS, accounts: { claude: [account('work'), account('home', { last: true })] } })],
  })
  const rig = await wizardRig(state)
  await rig.press('➕ New session')
  await rig.press('📁 app')
  expect(rig.buttons()).toEqual(['🔁 Change account', '↩️ Back'])
  expect(String(rig.bot.of('editMessageText').at(-1)?.params.text)).toContain('👤 home')
  await rig.press('🔁 Change account')
  await rig.press('Open with work')
  await rig.type('-')
  expect(rig.core.sent[0]).toEqual({
    type: 'perform',
    action: { type: 'session.start', machineId: 'box', cwd: '/w/app', provider: 'claude', accountId: 'work' },
  })
})

test('resume lists past sessions of the folder by title and resumes the picked one', async () => {
  const rig = await wizardRig(SINGLE, (core) => {
    core.pastSessions = [
      { sessionId: 'aaaaaaaa-1111', cwd: '/w/app', title: 'Fix the login', mtime: 2 },
      { sessionId: 'bbbbbbbb-2222', cwd: '/w/app', title: 'Add tests', mtime: 1 },
    ]
  })
  await rig.press('⏪ Resume')
  await rig.press('📁 app')
  expect(rig.core.pastCalls[0]?.slice(0, 2)).toEqual(['box', '/w/app'])
  expect(rig.buttons()).toEqual(['Fix the login', 'Add tests', '↩️ Back'])
  await rig.press('Add tests')
  expect(rig.core.sent).toEqual([
    { type: 'perform', action: { type: 'session.resumePast', machineId: 'box', cwd: '/w/app', sessionId: 'bbbbbbbb-2222', provider: 'claude' } },
  ])
  await waitFor(() => rig.bottoms() === 2, 'moved')
})

test('resume with no past sessions says so', async () => {
  const rig = await wizardRig(SINGLE)
  await rig.press('⏪ Resume')
  await rig.press('📁 app')
  expect(String(rig.bot.of('editMessageText').at(-1)?.params.text)).toBe('No past sessions in this folder')
  expect(rig.buttons()).toEqual(['↩️ Back'])
})

test('resuming a live session pings its topic instead', async () => {
  const live = conversation(1, { sessionId: 'cccccccc-3333', cwd: '/w/app' })
  const state = dashboardState({ machines: [machineEntry({ favorites: FOLDERS })], sessions: [sessionEntry(1)] })
  const rig = await wizardRig(state, (core) => {
    core.conversations.push(live)
    core.pastSessions = [{ sessionId: 'cccccccc-3333', cwd: '/w/app', title: 'Running one', mtime: 1 }]
  })
  await rig.core.ctx.refs.put('conversation', live.id, '777')
  await rig.press('⏪ Resume')
  await rig.press('📁 app')
  await rig.press('Running one')
  await waitFor(() => rig.bot.of('sendMessage').some((call) => call.params.text === '👉'), 'pinged')
  expect(rig.core.sent).toEqual([])
})

test('resume asks for the account when several exist and none was used last', async () => {
  const state = dashboardState({ machines: [machineEntry({ favorites: FOLDERS, accounts: { claude: [account('work'), account('home')] } })] })
  const rig = await wizardRig(state, (core) => {
    core.pastSessions = [{ sessionId: 'dddddddd-4', cwd: '/w/app', title: 'Old', mtime: 1 }]
  })
  await rig.press('⏪ Resume')
  await rig.press('📁 app')
  await rig.press('Old')
  expect(rig.buttons()).toEqual(['Open with work', 'Open with home', '↩️ Back'])
  await rig.press('Open with work')
  expect(rig.core.sent).toEqual([
    {
      type: 'perform',
      action: { type: 'session.resumePast', machineId: 'box', cwd: '/w/app', sessionId: 'dddddddd-4', provider: 'claude', accountId: 'work' },
    },
  ])
})

const REPO_STATE = dashboardState({
  machines: [
    machineEntry({ favorites: [{ label: 'app', path: '/w/app', repo: 'git@github.com:acme/app.git' }] }),
    machineEntry({
      id: 'lab',
      name: 'Lab',
      favorites: [
        { label: 'app', path: '/l/app', repo: 'https://github.com/acme/app' },
        { label: 'site', path: '/l/site', repo: 'git@github.com:acme/site.git' },
        { label: 'notes', path: '/l/notes', repo: 'git@gitlab.com:acme/notes.git' },
      ],
    }),
  ],
})

test('add repo offers the repos other machines have that this one lacks and adds the picked one', async () => {
  const rig = await wizardRig(REPO_STATE)
  await rig.press('➕ Add repo')
  expect(rig.buttons()).toEqual(['🖥 Box', '🖥 Lab', '↩️ Back'])
  await rig.press('🖥 Box')
  expect(rig.buttons()).toEqual(['site', '✍️ Type an address', '↩️ Back'])
  await rig.press('site')
  expect(rig.core.sent).toEqual([{ type: 'perform', action: { type: 'repo.add', machineId: 'box', label: 'site', repo: 'git@github.com:acme/site.git' } }])
  await waitFor(() => rig.bottoms() === 2, 'moved')
})

test('a typed repo address is validated and added, the answer is deleted', async () => {
  const rig = await wizardRig(REPO_STATE)
  await rig.press('➕ Add repo')
  await rig.press('🖥 Box')
  await rig.press('✍️ Type an address')
  expect(String(rig.bot.of('editMessageText').at(-1)?.params.text)).toContain('GitHub')
  await rig.type('https://github.com/acme/new-thing')
  expect(rig.core.sent).toEqual([
    { type: 'perform', action: { type: 'repo.add', machineId: 'box', label: 'new-thing', repo: 'https://github.com/acme/new-thing' } },
  ])
  await waitFor(() => rig.bottoms() === 2, 'moved')
  expect(rig.deleted().length).toBe(3)
})

test('an invalid typed address is answered from the catalog and nothing is added', async () => {
  const rig = await wizardRig(REPO_STATE)
  await rig.press('➕ Add repo')
  await rig.press('🖥 Box')
  await rig.press('✍️ Type an address')
  await rig.type('not an address')
  await waitFor(() => rig.bot.of('sendMessage').some((call) => call.params.text === t('en', 'repo_invalid_address')), 'invalid text')
  expect(rig.core.sent).toEqual([])
})

test('the address prompt times out after 60 seconds and later text is not taken as an address', async () => {
  const rig = await wizardRig(REPO_STATE)
  await rig.press('➕ Add repo')
  await rig.press('🖥 Box')
  await rig.press('✍️ Type an address')
  await waitFor(() => rig.sleeper.asked.includes(60_000), 'timer armed')
  rig.sleeper.release()
  await waitFor(() => rig.bottoms() === 2, 'prompt cleared')
  await rig.type('https://github.com/acme/late')
  expect(rig.core.sent.filter((intent) => intent.type === 'perform')).toEqual([])
})

test('Back deletes the picker, cancels the prompt and moves the dashboard down', async () => {
  const rig = await wizardRig(SINGLE)
  await rig.press('➕ New session')
  await rig.press('📁 app')
  await rig.press('↩️ Back')
  await waitFor(() => rig.bottoms() === 2, 'moved')
  expect(rig.deleted()).toContain(1002)
  await rig.type('name')
  expect(rig.core.sent.some((intent) => intent.type === 'perform')).toBe(false)
})

test('no online machine is a toast from the catalog and no picker', async () => {
  const rig = await wizardRig(dashboardState({ machines: [machineEntry({ online: false })] }))
  await rig.press('➕ New session')
  const answers = rig.bot.of('answerCallbackQuery')
  expect(answers.at(-1)?.params.text).toBe(t('en', 'no_machine'))
  expect(rig.bot.of('sendMessage')).toHaveLength(1)
})

test('a refused session.start from the typed name is shown from the catalog', async () => {
  const rig = await wizardRig(SINGLE, (core) => {
    core.reply = (intent) => (intent.type === 'perform' ? { ok: false, code: 'offline' } : { ok: true })
  })
  await rig.press('➕ New session')
  await rig.press('📁 app')
  await rig.type('x')
  await waitFor(() => rig.bot.of('sendMessage').some((call) => call.params.text === t('en', 'offline')), 'refusal text')
})

test('a button from a flow that is gone answers action_stale and does nothing', async () => {
  const rig = await wizardRig(SINGLE)
  await rig.send(tap('w:nope', { message_id: 900, message_thread_id: CONTROL_THREAD }))
  expect(rig.bot.of('answerCallbackQuery').at(-1)?.params.text).toBe(t('en', 'action_stale'))
  expect(rig.core.sent).toEqual([])
})

test('every picker button stays within 64 bytes even with long machine ids and paths', async () => {
  const long = 'm'.repeat(120)
  const state = dashboardState({
    machines: [
      machineEntry({ id: long, name: 'Long', favorites: [{ label: 'p', path: `/${'p'.repeat(300)}`, repo: `https://github.com/acme/${'r'.repeat(90)}` }] }),
      machineEntry({ id: 'other', name: 'Other', favorites: [{ label: 'q', path: '/q', repo: 'git@github.com:acme/q.git' }] }),
    ],
  })
  const rig = await wizardRig(state, (core) => {
    core.pastSessions = [{ sessionId: 's'.repeat(80), cwd: '/x', title: 'T'.repeat(200), mtime: 1 }]
  })
  const datas = (): string[] =>
    rig.bot.calls.flatMap((call) => {
      const markup = call.params.reply_markup as { inline_keyboard: { callback_data?: string }[][] } | undefined
      return (markup?.inline_keyboard ?? []).flat().map((button) => button.callback_data ?? '')
    })
  await rig.press('➕ New session')
  await rig.press('🖥 Long')
  await rig.press(`📁 p`)
  await rig.press('↩️ Back')
  await rig.press('⏪ Resume')
  await rig.press('🖥 Long')
  await rig.press('📁 p')
  await rig.press(`${'T'.repeat(59)}…`)
  await rig.press('➕ Add repo')
  await rig.press('🖥 Other')
  for (const data of datas()) expect(new TextEncoder().encode(data).length).toBeLessThanOrEqual(64)
  expect(ulid(1)).toBeDefined()
})
