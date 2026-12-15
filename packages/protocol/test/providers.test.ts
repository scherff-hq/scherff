import { describe, expect, test } from 'bun:test'
import {
  MAX_PERMISSION_OPTIONS,
  MAX_PROVIDERS,
  PERMISSION_OPTION_NAME_MAX,
  PROTOCOL_VERSION,
  decodeAgentToHub,
  decodeHubToAgent,
  providerInfoSchema,
  permissionRequestSchema,
} from '../src/index'

const CAPS = {
  accounts: false,
  usage: false,
  context: true,
  handoff: false,
  rollover: false,
  compact: false,
  terminal: false,
  resume: true,
  pastSessions: true,
  subagents: false,
  login: true,
}

const helloBase = {
  type: 'hello',
  protocol: PROTOCOL_VERSION,
  machineId: 'laptop',
  name: 'Laptop',
  version: '0.1.0',
  sessions: [],
  accounts: [],
  favorites: [],
}
const command = (name: string, args: unknown) => JSON.stringify({ type: 'command', requestId: 'r', name, args })
const option = (n: number) => ({ optionId: `o${String(n)}`, name: 'Allow', kind: 'allow_once' })
const request = (options: unknown) => ({ type: 'permission_request', request_id: 'r', tool_name: 't', description: 'd', input_preview: 'p', options })

describe('providers in hello', () => {
  test('a hello without providers is refused', () => {
    expect(decodeAgentToHub(JSON.stringify(helloBase))).toBeNull()
  })

  test('a hello with providers decodes and keeps capabilities', () => {
    const decoded = decodeAgentToHub(JSON.stringify({ ...helloBase, providers: [{ id: 'gemini', label: 'Gemini', capabilities: CAPS }] }))
    expect(decoded).toMatchObject({ providers: [{ id: 'gemini', capabilities: { login: true, resume: true } }] })
  })

  test('the activity flag is optional so an older agent without it still decodes, and it is kept when present', () => {
    const hello = (capabilities: object) => decodeAgentToHub(JSON.stringify({ ...helloBase, providers: [{ id: 'gemini', label: 'Gemini', capabilities }] }))
    expect(hello(CAPS)).not.toBeNull()
    expect(hello({ ...CAPS, activity: true })).toMatchObject({ providers: [{ capabilities: { activity: true } }] })
    expect(hello({ ...CAPS, activity: 'yes' })).toBeNull()
  })

  test('at most MAX_PROVIDERS entries', () => {
    const providers = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${String(i)}`, label: 'P', capabilities: CAPS }))
    expect(decodeAgentToHub(JSON.stringify({ ...helloBase, providers: providers(MAX_PROVIDERS) }))).not.toBeNull()
    expect(decodeAgentToHub(JSON.stringify({ ...helloBase, providers: providers(MAX_PROVIDERS + 1) }))).toBeNull()
  })

  test('a capability flag may not be missing', () => {
    const partial: Partial<typeof CAPS> = { ...CAPS }
    delete partial.login
    expect(providerInfoSchema.safeParse({ id: 'g', label: 'G', capabilities: partial }).success).toBe(false)
  })

  test('an empty id or label is refused', () => {
    expect(providerInfoSchema.safeParse({ id: '', label: 'G', capabilities: CAPS }).success).toBe(false)
    expect(providerInfoSchema.safeParse({ id: 'g', label: '', capabilities: CAPS }).success).toBe(false)
  })
})

describe('provider on launch and resume', () => {
  test('launch and resume without a provider are rejected', () => {
    expect(decodeHubToAgent(command('launch', { cwd: '/w' }))).toBeNull()
    expect(decodeHubToAgent(command('resume', { cwd: '/w', sessionId: 's' }))).toBeNull()
    expect(decodeHubToAgent(command('launch', { cwd: '/w', provider: '' }))).toBeNull()
  })

  test('the provider survives decoding', () => {
    expect(decodeHubToAgent(command('launch', { cwd: '/w', provider: 'gemini' }))).toMatchObject({ args: { provider: 'gemini' } })
    expect(decodeHubToAgent(command('resume', { cwd: '/w', provider: 'gemini', sessionId: 's' }))).toMatchObject({ args: { provider: 'gemini' } })
  })
})

describe('permission options', () => {
  test('options are optional, up to MAX_PERMISSION_OPTIONS, name capped', () => {
    expect(permissionRequestSchema.safeParse(request(undefined)).success).toBe(true)
    const many = (n: number) => Array.from({ length: n }, (_, i) => option(i))
    expect(permissionRequestSchema.safeParse(request(many(MAX_PERMISSION_OPTIONS))).success).toBe(true)
    expect(permissionRequestSchema.safeParse(request(many(MAX_PERMISSION_OPTIONS + 1))).success).toBe(false)
    expect(permissionRequestSchema.safeParse(request([{ ...option(1), name: 'n'.repeat(PERMISSION_OPTION_NAME_MAX) }])).success).toBe(true)
    expect(permissionRequestSchema.safeParse(request([{ ...option(1), name: 'n'.repeat(PERMISSION_OPTION_NAME_MAX + 1) }])).success).toBe(false)
  })

  test('kind is one of the four ACP kinds', () => {
    for (const kind of ['allow_once', 'allow_always', 'reject_once', 'reject_always']) {
      expect(permissionRequestSchema.safeParse(request([{ ...option(1), kind }])).success).toBe(true)
    }
    expect(permissionRequestSchema.safeParse(request([{ ...option(1), kind: 'maybe' }])).success).toBe(false)
    expect(permissionRequestSchema.safeParse(request([{ ...option(1), optionId: '' }])).success).toBe(false)
  })

  test('a verdict may carry an optionId, never an empty one', () => {
    const verdict = (extra: object) => command('verdict', { tag: 't', requestId: 'r', behavior: 'allow', ...extra })
    expect(decodeHubToAgent(verdict({ optionId: 'proceed_once' }))).toMatchObject({ args: { optionId: 'proceed_once' } })
    expect(decodeHubToAgent(verdict({}))).not.toBeNull()
    expect(decodeHubToAgent(verdict({ optionId: '' }))).toBeNull()
  })
})

describe('thought mirror event and provider login', () => {
  test('a thought mirror event decodes', () => {
    const m = { type: 'mirror', tag: 't', events: [{ kind: 'thought', text: 'hmm' }] }
    expect(decodeAgentToHub(JSON.stringify(m))).toEqual(m as never)
    expect(decodeAgentToHub(JSON.stringify({ ...m, events: [{ kind: 'thought' }] }))).toBeNull()
  })

  test('login commands need a provider, the code is capped at 512 characters', () => {
    expect(decodeHubToAgent(command('providerLogin', {}))).toBeNull()
    expect(decodeHubToAgent(command('providerLoginCode', { provider: 'g', code: 'c'.repeat(512) }))).not.toBeNull()
    expect(decodeHubToAgent(command('providerLoginCode', { provider: 'g', code: 'c'.repeat(513) }))).toBeNull()
    expect(decodeHubToAgent(command('providerLoginCode', { provider: 'g', code: '' }))).toBeNull()
  })

  test('providerLogin takes an account id or add, never both', () => {
    expect(decodeHubToAgent(command('providerLogin', { provider: 'g', add: true }))).toMatchObject({ args: { provider: 'g', add: true } })
    expect(decodeHubToAgent(command('providerLogin', { provider: 'g', accountId: 'a1b2c3d4' }))).toMatchObject({ args: { accountId: 'a1b2c3d4' } })
    expect(decodeHubToAgent(command('providerLogin', { provider: 'g', accountId: '' }))).toBeNull()
    expect(decodeHubToAgent(command('providerLogin', { provider: 'g', add: false }))).toBeNull()
    expect(decodeHubToAgent(command('providerLogin', { provider: 'g', add: true, accountId: 'a1b2c3d4' }))).toBeNull()
  })

  test('loginResult carries an account id and the duplicate code', () => {
    const result = { type: 'loginResult', provider: 'g', ok: false, code: 'duplicate', email: 'a@example.com', accountId: 'a1b2c3d4' }
    expect(decodeAgentToHub(JSON.stringify(result))).toEqual(result as never)
  })

  test('loginPrompt needs a url, loginResult needs ok', () => {
    expect(decodeAgentToHub(JSON.stringify({ type: 'loginPrompt', provider: 'g' }))).toBeNull()
    expect(decodeAgentToHub(JSON.stringify({ type: 'loginPrompt', provider: 'g', url: '' }))).toBeNull()
    expect(decodeAgentToHub(JSON.stringify({ type: 'loginResult', provider: 'g' }))).toBeNull()
  })
})
