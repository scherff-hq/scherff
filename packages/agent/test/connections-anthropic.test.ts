import { describe, expect, test } from 'bun:test'
import { listAnthropicModels } from '../src/connections/anthropic'
import { agentErrorOf } from '../src/util/failure'
import { failureOf } from './support/failure'

const KEY = 'sk-ant-test-0000000000000000'

function rig(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetchFn = (async (input: string, init?: RequestInit) => {
    const url = input
    calls.push({ url, init: init ?? {} })
    return respond(url, init ?? {})
  }) as unknown as typeof fetch
  return { calls, fetchFn }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

describe('listAnthropicModels', () => {
  test('follows pages', async () => {
    const r = rig((url) =>
      url.includes('after_id=a')
        ? json({ data: [{ id: 'm2' }], has_more: false, last_id: 'm2' })
        : json({ data: [{ id: 'm1', display_name: 'Model One' }], has_more: true, last_id: 'a' }),
    )
    const models = await listAnthropicModels(KEY, { fetch: r.fetchFn })
    expect(r.calls).toHaveLength(2)
    expect(r.calls[1]?.url).toContain('after_id=a')
    expect(models).toEqual([
      { id: 'm1', label: 'Model One' },
      { id: 'm2', label: 'm2' },
    ])
  })

  test('sends the key only as a header', async () => {
    const r = rig(() => json({ data: [{ id: 'm1' }], has_more: false }))
    await listAnthropicModels(KEY, { fetch: r.fetchFn })
    const call = r.calls[0]
    const headers = new Headers(call?.init.headers)
    expect(headers.get('x-api-key')).toBe(KEY)
    expect(headers.get('anthropic-version')).toBe('2023-06-01')
    expect(call?.url).not.toContain(KEY)
    expect(call?.url.startsWith('https://api.anthropic.com/v1/models?limit=100')).toBe(true)
  })

  test('maps failures', async () => {
    const cases: [() => Response | Promise<Response>, string][] = [
      [() => json({}, 401), 'connection_key_rejected'],
      [() => json({}, 403), 'connection_key_rejected'],
      [() => json({}, 500), 'connection_unreachable'],
      [
        () => {
          throw new TypeError(`network down ${KEY}`)
        },
        'connection_unreachable',
      ],
      [() => json({ data: [], has_more: false }), 'connection_no_models'],
    ]
    for (const [respond, code] of cases) {
      const failure = await failureOf(listAnthropicModels(KEY, { fetch: rig(respond).fetchFn }))
      expect(failure.code).toBe(code as never)
      expect(JSON.stringify(agentErrorOf(failure))).not.toContain(KEY)
    }
  })

  test('a page that repeats itself ends the listing', async () => {
    const r = rig(() => json({ data: [], has_more: true, last_id: 'a' }))
    expect((await failureOf(listAnthropicModels(KEY, { fetch: r.fetchFn }))).code).toBe('connection_no_models')
  })

  test('a timeout is unreachable', async () => {
    const r = rig(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            reject(new Error('aborted'))
          })
        }),
    )
    const failure = await failureOf(listAnthropicModels(KEY, { fetch: r.fetchFn, timeoutMs: 5 }))
    expect(failure.code).toBe('connection_unreachable')
    expect(JSON.stringify(agentErrorOf(failure))).not.toContain(KEY)
  })
})
