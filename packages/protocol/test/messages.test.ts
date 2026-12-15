import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import {
  MAX_HELLO_SESSIONS,
  MAX_MIRROR_EVENTS,
  MAX_TRANSCRIPT_LINES,
  PROTOCOL_VERSION,
  accountsMessageSchema,
  agentToBridgeSchema,
  decode,
  decodeAgentToHub,
  decodeHubToAgent,
  helloSchema,
  hookEventSchema,
  mirrorEventSchema,
  providerLoginResultSchema,
  sessionInfoSchema,
  type AgentToHub,
  type HookEvent,
  type HubToAgent,
  type MirrorEvent,
  type SessionInfo,
  MAX_INSTALLABLE_PROVIDERS,
} from '../src/index'

const session: SessionInfo = { tag: 't1', provider: 'claude', cwd: '/w', status: 'idle', connected: true, lastSeen: 1, sessionId: 's1', account: 'default' }

const CAPS = {
  accounts: true,
  usage: true,
  context: true,
  handoff: true,
  rollover: true,
  compact: true,
  terminal: true,
  resume: true,
  pastSessions: true,
  subagents: true,
  login: false,
}

const hello = {
  type: 'hello',
  protocol: PROTOCOL_VERSION,
  machineId: 'laptop',
  name: 'Laptop',
  version: '0.1.0',
  sessions: [session],
  providers: [{ id: 'claude', label: 'Claude', capabilities: CAPS }],
  accounts: [{ id: 'default', isDefault: true, email: 'a@b' }],
  favorites: [{ label: 'repo', path: '/w/repo', repo: 'git@x:y.git' }],
} satisfies AgentToHub

const agentMessages: AgentToHub[] = [
  hello,
  { type: 'sessionEvent', event: { kind: 'hook', hook: { tag: 't1', hook_event_name: 'Stop', session_id: 's1', cwd: '/w' } } },
  {
    type: 'sessionEvent',
    event: {
      kind: 'hook',
      hookId: 'h1',
      hook: { tag: 't1', hook_event_name: 'PreToolUse', session_id: 's1', cwd: '/w', tool_name: 'AskUserQuestion', tool_input: { q: 1 } },
      recap: { prompt: 'p', reply: 'r', images: 2 },
    },
  },
  { type: 'sessionEvent', event: { kind: 'bridge', session } },
  {
    type: 'sessionEvent',
    event: {
      kind: 'permission',
      tag: 't1',
      request: { type: 'permission_request', request_id: 'r1', tool_name: 'Bash', description: 'd', input_preview: 'ls' },
    },
  },
  {
    type: 'sessionEvent',
    event: {
      kind: 'permission',
      tag: 't1',
      request: {
        type: 'permission_request',
        request_id: 'r2',
        tool_name: 'shell',
        description: 'd',
        input_preview: 'ls',
        options: [
          { optionId: 'proceed_once', name: 'Allow', kind: 'allow_once' },
          { optionId: 'cancel', name: 'Reject', kind: 'reject_once' },
        ],
      },
    },
  },
  {
    type: 'mirror',
    tag: 't1',
    events: [
      { kind: 'text', text: 'hi' },
      { kind: 'prompt', text: 'p', images: 1 },
      { kind: 'tool_call', id: 'c', tool: 'Bash', summary: 'ls' },
      { kind: 'tool_result', id: 'c', tool: 'Bash', output: 'o', isError: false },
      { kind: 'thought', text: 'thinking' },
      { kind: 'limit', id: 'l' },
      { kind: 'too_long', id: 'l2' },
    ],
  },
  { type: 'transcriptAppend', sessionId: 's1', offset: 0, lines: ['{"a":1}'] },
  { type: 'usage', entries: [{ accountId: 'default', usage: { fiveHour: { utilization: 12, resetsAt: 'x' } } }, { accountId: 'b' }] },
  { type: 'login', event: { kind: 'url', url: 'https://x' } },
  { type: 'loginPrompt', provider: 'gemini', url: 'https://accounts.example/auth' },
  { type: 'loginResult', provider: 'gemini', ok: true },
  { type: 'loginResult', provider: 'gemini', ok: false, reason: 'wrong code' },
  { type: 'login', event: { kind: 'done', result: { kind: 'saved', email: 'a@b' } } },
  { type: 'login', event: { kind: 'done', result: { kind: 'cancelled' } } },
  { type: 'accounts', accounts: [{ id: 'default', isDefault: true }] },
  { type: 'result', requestId: 'r', ok: true, data: { any: 1 } },
  { type: 'result', requestId: 'r', ok: true },
  { type: 'result', requestId: 'r', ok: false, error: { code: 'git_failed', params: { n: 1, s: 'x' }, detail: 'raw' } },
  { type: 'syncRequest', requestId: 'q1', cwd: '/w' },
  { type: 'trustRequest', requestId: 'q2', cwd: '/w' },
  { type: 'trustCancel', requestId: 'q2' },
  { type: 'fileOffer', fileId: 'f1', tag: 't1', name: 'a.txt', size: 3, caption: 'c' },
  { type: 'favorites', favorites: [{ label: 'demo', path: '/w', repo: 'git@x:demo.git' }] },
  { type: 'rollover', tag: 't1', toTitle: 'next' },
  { type: 'rollover', tag: 't1', toTitle: 'next', toTag: 't2' },
  { type: 'rollover', tag: 't1', toTitle: 'next', toTag: 't2', toProvider: 'gemini', keep: true },
  { type: 'rolloverFailed', tag: 't1', toProvider: 'gemini', error: { code: 'rollover_hello_timeout' } },
  { type: 'rolloverFailed', tag: 't1', toProvider: 'gemini', error: { code: 'provider_unknown', params: { provider: 'gemini', machine: 'Mac' } } },
  { type: 'termData', streamId: 's1', data: 'héllo\r\n' },
  { type: 'termReset', streamId: 's1', cols: 80, rows: 24, cursorX: 3, cursorY: 4, snapshot: 'a\nb' },
  { type: 'termEnd', streamId: 's1' },
  { type: 'plugin', plugin: 'my-plugin', kind: 'ping', payload: { a: [1, 2] } },
  { type: 'ping', id: 1 },
  { type: 'pong', id: 1 },
]

const commandArgs = {
  inbound: { tag: 't1', text: 'hello' },
  verdict: { tag: 't1', requestId: 'r1', behavior: 'allow', optionId: 'proceed_once' },
  launch: { cwd: '/w', provider: 'claude', name: 'n', accountId: 'a' },
  resume: { cwd: '/w', provider: 'gemini', sessionId: 's1', name: 'plan 2' },
  providerLogin: { provider: 'gemini' },
  providerLoginCode: { provider: 'gemini', code: '4/0AbC' },
  stop: { tag: 't1' },
  stopIfDetached: { tag: 't1' },
  close: { tag: 't1', pane: '%3' },
  rolloverStart: { tag: 't1', provider: 'gemini', accountId: 'a', keep: true },
  isDetached: { tag: 't1' },
  subagents: { tag: 't1' },
  switchAccount: { sessionId: 's1', accountId: 'b' },
  loginStart: {},
  loginCode: { code: 'abc' },
  loginCancel: { key: 'abcd1234' },
  accountRemove: { accountId: 'b' },
  handoffPrepare: { sessionId: 's1', wip: true },
  handoffReceive: { sessionId: 's1', targetPath: '/srv/w', git: { branch: 'main', sha: 'abc' }, accountId: 'a', name: 'plan 2' },
  transcriptResend: { sessionId: 's1', fromOffset: 10 },
  isHosted: { tag: 't1', pid: 42 },
  pastSessions: { cwd: '/w', limit: 8 },
  answerQuestion: { tag: 't1', questions: [{ question: 'Q?', options: [{ label: 'A' }] }], picks: [{ option: 0 }] },
  syncPrepare: { cwd: '/w' },
  syncApply: { path: '/w', target: { branch: 'main', sha: 'a'.repeat(40), wip: true, refs: ['scherff/wip/mac/main'] }, backupFirst: true },
  localWork: { path: '/w' },
  repoAdd: { label: 'blog', repo: 'git@github.com:o/blog.git' },
  providerInstall: { provider: 'gemini' },
  terminal: { tag: 't1', type: '! ls', keys: ['Down'], screen: true },
  filePut: { tag: 't1', transferId: 'x1', name: 'photo.jpg', offset: 0, data: 'AAEC', done: true },
  fileGet: { fileId: 'f1', offset: 0, length: 3 },
  fileDone: { fileId: 'f1', ok: false, error: 'boom' },
  termOpen: { tag: 't1', streamId: 's1' },
  termInput: { streamId: 's1', data: '\x1b[A' },
  termClose: { streamId: 's1' },
}

const command = (name: string, args: unknown, requestId = 'r') => ({ type: 'command', requestId, name, args })

const hubMessages = [
  ...Object.entries(commandArgs).map(([name, args]) => command(name, args, `q-${name}`)),
  { type: 'hookReply', hookId: 'h1', response: { hookSpecificOutput: { x: 1 } } },
  { type: 'hookReply', hookId: 'h1' },
  { type: 'syncReply', requestId: 'q1', notices: [{ code: 'sync_pulled', params: { name: 'Mac', changes: 2 } }] },
  { type: 'syncReply', requestId: 'q1', choice: { name: 'Mac', token: 'tok' } },
  { type: 'syncReply', requestId: 'q1' },
  { type: 'trustReply', requestId: 'q2', trust: true },
  { type: 'transcriptOffsets', offsets: [{ sessionId: 's1', offset: 4 }] },
  { type: 'plugin', plugin: 'my-plugin', kind: 'pong', payload: 'x' },
  { type: 'ping', id: 2 },
  { type: 'pong', id: 2 },
] as HubToAgent[]

describe('schemas', () => {
  test('every agent message round-trips', () => {
    for (const m of agentMessages) expect(decodeAgentToHub(JSON.stringify(m))).toEqual(m)
  })

  test('every hub message round-trips, one per command name', () => {
    expect(Object.keys(commandArgs).length).toBe(35)
    for (const m of hubMessages) expect(decodeHubToAgent(JSON.stringify(m))).toEqual(m)
  })

  test('decode reads both directions and rejects garbage', () => {
    expect(decode(JSON.stringify(hello))).toEqual(hello)
    const ping: HubToAgent = { type: 'ping', id: 3 }
    expect(decode(JSON.stringify(ping))).toEqual(ping)
    expect(decode('{not json')).toBeNull()
    expect(decode('null')).toBeNull()
  })

  test('hook events keep extra fields', () => {
    const m = { type: 'sessionEvent', event: { kind: 'hook', hook: { tag: 't', hook_event_name: 'Stop', session_id: 's', cwd: '/', extra: 5 } } }
    expect(decodeAgentToHub(JSON.stringify(m))).toEqual(m as AgentToHub)
  })

  test('inferred types match the schemas', () => {
    const hook: HookEvent = hookEventSchema.parse({ tag: 't', hook_event_name: 'x', session_id: 's', cwd: '/' })
    const mirror: MirrorEvent = mirrorEventSchema.parse({ kind: 'limit', id: 'l' })
    expect([hook.tag, mirror.kind]).toEqual(['t', 'limit'])
  })

  test('sessionInfoSchema keeps pane, remote and contextLimit', () => {
    const parsed = sessionInfoSchema.parse({ ...session, pane: '%7', remote: 'git@github.com:o/r.git', contextLimit: 1_000_000 })
    expect([parsed.pane, parsed.remote, parsed.contextLimit]).toEqual(['%7', 'git@github.com:o/r.git', 1_000_000])
  })

  test('sessionInfoSchema output has no threadId or contextLine', () => {
    const parsed = sessionInfoSchema.parse({ ...session, threadId: 5, contextLine: 'x' })
    expect('threadId' in parsed).toBe(false)
    expect('contextLine' in parsed).toBe(false)
  })

  test('termInput is capped at 4096 characters', () => {
    const cmd = (data: string) => JSON.stringify(command('termInput', { streamId: 's', data }))
    expect(decodeHubToAgent(cmd('a'.repeat(4096)))).not.toBeNull()
    expect(decodeHubToAgent(cmd('a'.repeat(4097)))).toBeNull()
    expect(decodeHubToAgent(cmd(''))).toBeNull()
  })

  test('the resume and handoff names are capped at 200 characters', () => {
    const resume = (name: string) => JSON.stringify(command('resume', { cwd: '/w', provider: 'claude', sessionId: 's1', name }))
    expect(decodeHubToAgent(resume('n'.repeat(200)))).not.toBeNull()
    expect(decodeHubToAgent(resume('n'.repeat(201)))).toBeNull()
  })

  test('syncApply rejects an empty ref list', () => {
    expect(decodeHubToAgent(JSON.stringify(command('syncApply', { path: '/w', target: { refs: [] } })))).toBeNull()
  })

  test('terminal text must be a single line', () => {
    expect(decodeHubToAgent(JSON.stringify(command('terminal', { tag: 't', text: 'a\nb' })))).toBeNull()
  })

  test('answerQuestion needs one pick per question', () => {
    const questions = [{ question: 'Q?', options: [{ label: 'A' }] }]
    expect(decodeHubToAgent(JSON.stringify(command('answerQuestion', { tag: 't', questions, picks: [] })))).toBeNull()
  })

  test('accounts message, cancelled login result and optional loginCancel key decode', () => {
    expect(decodeHubToAgent(JSON.stringify(command('loginCancel', {})))).not.toBeNull()
    const withPermission = {
      ...hello,
      permissions: [{ tag: 't', request: { type: 'permission_request', request_id: 'p', tool_name: 'Bash', description: 'd', input_preview: 'i' } }],
    }
    expect(decodeAgentToHub(JSON.stringify(withPermission))).not.toBeNull()
  })
})

describe('installable providers', () => {
  const installable = [{ id: 'gemini', label: 'Gemini' }]

  test('hello and the accounts message carry an optional installable list and providers', () => {
    const withList = { ...hello, installable }
    expect(decodeAgentToHub(JSON.stringify(withList))).toEqual(withList as AgentToHub)
    expect(decodeAgentToHub(JSON.stringify(hello))).toEqual(hello)
    const accounts = { type: 'accounts', accounts: [], providers: hello.providers, installable }
    expect(decodeAgentToHub(JSON.stringify(accounts))).toEqual(accounts as AgentToHub)
  })

  test('a list beyond the limit is rejected', () => {
    const many = Array.from({ length: MAX_INSTALLABLE_PROVIDERS + 1 }, (_, i) => ({ id: `p${String(i)}`, label: 'P' }))
    expect(decodeAgentToHub(JSON.stringify({ ...hello, installable: many }))).toBeNull()
  })
})

describe('rejections', () => {
  test('unknown types are rejected', () => {
    expect(decodeAgentToHub(JSON.stringify({ type: 'shell', cmd: 'rm -rf /' }))).toBeNull()
    expect(decodeHubToAgent(JSON.stringify({ type: 'exec', cmd: 'x' }))).toBeNull()
    expect(decodeHubToAgent(JSON.stringify(command('exec', {})))).toBeNull()
    expect(decodeAgentToHub(JSON.stringify(command('stop', { tag: 't' })))).toBeNull()
    expect(decodeHubToAgent(JSON.stringify(hello))).toBeNull()
  })

  test('hello without a protocol field is rejected', () => {
    const withoutProtocol: Record<string, unknown> = { ...hello }
    delete withoutProtocol.protocol
    expect(decodeAgentToHub(JSON.stringify(withoutProtocol))).toBeNull()
    expect(decodeAgentToHub(JSON.stringify({ ...hello, protocol: 'two' }))).toBeNull()
  })

  test('inbound carries only text, a stray images count is dropped', () => {
    const decoded = decodeHubToAgent(JSON.stringify(command('inbound', { tag: 't1', text: 'hello', images: 1 })))
    expect(decoded).toEqual({ type: 'command', requestId: 'r', name: 'inbound', args: { tag: 't1', text: 'hello' } })
    expect(agentToBridgeSchema.parse({ type: 'inbound', text: 'hello', images: 2 })).toEqual({ type: 'inbound', text: 'hello' })
  })

  test('jobEvent is gone', () => {
    const job = { type: 'jobEvent', id: 'j', source: 's', phase: 'started' }
    expect(decodeAgentToHub(JSON.stringify(job))).toBeNull()
  })

  test('bad json and bad args are rejected', () => {
    expect(decodeAgentToHub('{not json')).toBeNull()
    expect(decodeHubToAgent(JSON.stringify(command('stop', {})))).toBeNull()
    expect(decodeHubToAgent(JSON.stringify(command('stop', { tag: 't' }, '')))).toBeNull()
    expect(decodeHubToAgent(JSON.stringify(command('verdict', { tag: 't', requestId: 'x', behavior: 'maybe' })))).toBeNull()
    expect(decodeAgentToHub(JSON.stringify({ type: 'transcriptAppend', sessionId: 's', offset: -1, lines: [] }))).toBeNull()
  })

  test('a failed result needs a structured error', () => {
    expect(decodeAgentToHub(JSON.stringify({ type: 'result', requestId: 'r', ok: false }))).toBeNull()
    expect(decodeAgentToHub(JSON.stringify({ type: 'result', requestId: 'r', ok: false, error: 'boom' }))).toBeNull()
    expect(decodeAgentToHub(JSON.stringify({ type: 'result', requestId: 'r', ok: false, error: { code: 'nope' } }))).toBeNull()
  })

  test('batch sizes are capped', () => {
    const lines = (n: number) => JSON.stringify({ type: 'transcriptAppend', sessionId: 's', offset: 0, lines: Array(n).fill('l') })
    expect(decodeAgentToHub(lines(MAX_TRANSCRIPT_LINES))).not.toBeNull()
    expect(decodeAgentToHub(lines(MAX_TRANSCRIPT_LINES + 1))).toBeNull()
    const mirror = (n: number) => JSON.stringify({ type: 'mirror', tag: 't', events: Array(n).fill({ kind: 'text', text: 'x' }) })
    expect(decodeAgentToHub(mirror(MAX_MIRROR_EVENTS))).not.toBeNull()
    expect(decodeAgentToHub(mirror(MAX_MIRROR_EVENTS + 1))).toBeNull()
    const helloWith = (n: number) => JSON.stringify({ ...hello, sessions: Array(n).fill(session) })
    expect(decodeAgentToHub(helloWith(MAX_HELLO_SESSIONS))).not.toBeNull()
    expect(decodeAgentToHub(helloWith(MAX_HELLO_SESSIONS + 1))).toBeNull()
  })

  test('the per-message version literal is not required', () => {
    expect(decodeAgentToHub(JSON.stringify({ v: 1, type: 'ping', id: 1 }))).toEqual({ type: 'ping', id: 1 })
  })
})

describe('provider accounts on the wire', () => {
  test('old hub view keeps Claude-only accounts and entries', () => {
    const msg = {
      type: 'usage',
      entries: [{ accountId: 'default', usage: { sevenDay: { utilization: 85 } } }],
      providerEntries: [{ provider: 'gemini', accountId: 'default', usage: { limits: [] } }],
    }
    expect(decodeAgentToHub(JSON.stringify(msg))).toMatchObject({ providerEntries: [{ provider: 'gemini' }] })
    const oldUsage = z.object({ type: z.literal('usage'), entries: z.array(z.object({ accountId: z.string(), usage: z.unknown().optional() })) })
    expect(oldUsage.parse(msg)).toEqual({ type: 'usage', entries: msg.entries })
    const accounts = { type: 'accounts', accounts: [], providerAccounts: [{ provider: 'gemini', id: 'default', isDefault: true, loggedIn: true }] }
    expect(accountsMessageSchema.parse(accounts).providerAccounts?.[0]?.loggedIn).toBe(true)
    expect(helloSchema.safeParse({ ...hello, providerAccounts: [{ provider: '', id: 'default', isDefault: true }] }).success).toBe(false)
    expect(providerLoginResultSchema.parse({ type: 'loginResult', provider: 'gemini', ok: true, email: 'a@example.com' }).email).toBe('a@example.com')
  })
})
