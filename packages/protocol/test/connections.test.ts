import { describe, expect, test } from 'bun:test'
import { COMMAND_TIMEOUTS_MS, NON_RETRYABLE, commandArgsSchemas, commandResultSchemas, connectionKeySchema, modelIdSchema } from '../src/index'

describe('connection schemas', () => {
  test('a pasted key is trimmed and inner whitespace is refused', () => {
    expect(connectionKeySchema.parse(' sk-ant-test-0000000000000000\n')).toBe('sk-ant-test-0000000000000000')
    expect(connectionKeySchema.safeParse('sk-ant test-000000').success).toBe(false)
  })
  test('a model id cannot look like a flag', () => {
    expect(modelIdSchema.safeParse('--dangerously-skip-permissions').success).toBe(false)
    expect(modelIdSchema.parse('claude-x-1[1m]')).toBe('claude-x-1[1m]')
  })
  test('launch accepts a model and connectionAdd is not retried', () => {
    expect(commandArgsSchemas.launch.parse({ cwd: '/a', provider: 'claude', model: 'm1' }).model).toBe('m1')
    expect(NON_RETRYABLE.has('connectionAdd')).toBe(true)
    expect(COMMAND_TIMEOUTS_MS.connectionAdd).toBe(30_000)
    expect(commandResultSchemas.connectionAdd.parse({ accountId: 'a1' })).toEqual({ accountId: 'a1' })
  })
})
