import { describe, expect, test } from 'bun:test'
import {
  AGENT_ERROR_CODES,
  COMMAND_NAMES,
  COMMAND_TIMEOUTS_MS,
  NON_RETRYABLE,
  PROTOCOL_VERSION,
  UNKNOWN_COMMAND,
  agentErrorSchema,
  commandArgsSchemas,
  commandResultSchemas,
  decodeHubToAgent,
  readHelloProtocol,
  unknownCommandResult,
  validBranchName,
  type CommandName,
} from '../src/index'

describe('command timeouts and retry policy', () => {
  test('every command has a timeout with the agreed values', () => {
    expect(Object.keys(COMMAND_TIMEOUTS_MS).sort()).toEqual(Object.keys(commandArgsSchemas).sort())
    expect(COMMAND_TIMEOUTS_MS.launch).toBe(60_000)
    expect(COMMAND_TIMEOUTS_MS.resume).toBe(60_000)
    expect(COMMAND_TIMEOUTS_MS.switchAccount).toBe(75_000)
    expect(COMMAND_TIMEOUTS_MS.loginStart).toBe(30_000)
    expect(COMMAND_TIMEOUTS_MS.repoAdd).toBe(600_000)
    expect(COMMAND_TIMEOUTS_MS.providerInstall).toBe(600_000)
    for (const name of ['inbound', 'verdict', 'stop', 'loginCode', 'loginCancel', 'accountRemove', 'close', 'isDetached'] as CommandName[]) {
      expect(COMMAND_TIMEOUTS_MS[name]).toBe(15_000)
    }
  })

  test('launch-type commands are never retried', () => {
    for (const name of [
      'launch',
      'resume',
      'switchAccount',
      'loginStart',
      'providerLogin',
      'providerLoginCode',
      'handoffReceive',
      'providerInstall',
      'close',
      'rolloverStart',
      'termOpen',
      'termInput',
      'termClose',
    ] as CommandName[]) {
      expect(NON_RETRYABLE.has(name)).toBe(true)
    }
    expect(NON_RETRYABLE.has('isDetached')).toBe(false)
    expect(NON_RETRYABLE.has('inbound')).toBe(false)
  })

  test('every command has a result schema', () => {
    expect(Object.keys(commandResultSchemas).sort()).toEqual([...COMMAND_NAMES].sort())
  })
})

describe('unknown commands', () => {
  test('unknownCommandResult only answers command frames with a requestId', () => {
    expect(unknownCommandResult('{"type":"command","requestId":"r1","name":"x"}')).toEqual({
      type: 'result',
      requestId: 'r1',
      ok: false,
      error: UNKNOWN_COMMAND,
    })
    expect(unknownCommandResult('{"type":"command","name":"x"}')).toBeNull()
    expect(unknownCommandResult('{"type":"hookReply","requestId":"r1"}')).toBeNull()
    expect(unknownCommandResult('not json')).toBeNull()
  })

  test('the answer is a structured error code', () => {
    expect(agentErrorSchema.parse(UNKNOWN_COMMAND)).toEqual({ code: 'unknown_command' })
    expect(decodeHubToAgent('{"type":"command","requestId":"r","name":"x","args":{}}')).toBeNull()
  })
})

describe('error codes', () => {
  test('cover the handoff, repo and sync failures', () => {
    for (const code of [
      'handoff_no_repo',
      'handoff_too_large',
      'repo_no_repos_dir',
      'repo_clone_failed',
      'sync_busy',
      'sync_partial_staged',
      'sync_assume_unchanged',
      'git_timeout',
      'cwd_refused',
      'cwd_missing',
      'background_agents_running',
      'provider_unknown',
      'provider_auth',
      'provider_failed',
      'provider_exited',
      'provider_limit',
      'resume_failed',
    ]) {
      expect(AGENT_ERROR_CODES as readonly string[]).toContain(code)
    }
    expect(new Set(AGENT_ERROR_CODES).size).toBe(AGENT_ERROR_CODES.length)
  })

  test('params only hold strings and numbers', () => {
    expect(agentErrorSchema.safeParse({ code: 'git_failed', params: { a: true } }).success).toBe(false)
  })
})

describe('hello protocol peek', () => {
  test('reads the protocol before full parsing', () => {
    expect(readHelloProtocol(JSON.stringify({ type: 'hello', protocol: 9, junk: true }))).toBe(9)
    expect(readHelloProtocol(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION }))).toBe(PROTOCOL_VERSION)
    expect(readHelloProtocol(JSON.stringify({ type: 'hello' }))).toBeNull()
    expect(readHelloProtocol(JSON.stringify({ type: 'ping', protocol: 2 }))).toBeNull()
    expect(readHelloProtocol('nope')).toBeNull()
  })

  test('protocol version is 4', () => {
    expect(PROTOCOL_VERSION).toBe(4)
  })
})

describe('branch names', () => {
  test('refuses unsafe names', () => {
    for (const name of ['', '-x', '+x', 'a:b', 'a..b', 'a\nb', 'a\u007fb', 'x'.repeat(201)]) expect(validBranchName(name)).toBe(false)
    expect(validBranchName('feature/ğ-1')).toBe(true)
  })
})

describe('terminal command schema', () => {
  test('rejects multi-line text and unknown keys', () => {
    const schema = commandArgsSchemas.terminal
    expect(schema.safeParse({ tag: 't', type: 'ls' }).success).toBe(true)
    expect(schema.safeParse({ tag: 't', type: 'ls\nrm -rf ~' }).success).toBe(false)
    expect(schema.safeParse({ tag: 't', keys: ['C-c'] }).success).toBe(false)
  })
})
