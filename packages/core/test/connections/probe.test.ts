import { describe, expect, test } from 'bun:test'
import { probe, probeWire } from '../../src/connections/kinds'

const BASE = 'http://127.0.0.1:1/v1'
const answering = (answer: () => Response): typeof fetch => (() => Promise.resolve(answer())) as unknown as typeof fetch

function watched(headers: Record<string, string>, chunk?: Uint8Array) {
  const seen = { cancelled: 0 }
  const answer = () =>
    new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          if (chunk !== undefined) controller.enqueue(chunk)
        },
        cancel() {
          seen.cancelled += 1
        },
      }),
      { headers },
    )
  return { seen, fetch: answering(answer) }
}

describe('the size of what a probe reads', () => {
  test('a body declared over the limit is cancelled at once', async () => {
    const big = watched({ 'content-length': '100000' })
    expect(await probeWire(BASE, undefined, big.fetch)).toBe('connection_format_unsupported')
    expect(big.seen.cancelled).toBe(2)
  })

  test('a long real model list is read whole', async () => {
    const data = Array.from({ length: 800 }, (_, i) => ({ id: `m${String(i)}`, context_length: 8000, description: 'd'.repeat(4000) }))
    expect(
      await probe(
        'openai',
        BASE,
        undefined,
        answering(() => Response.json({ data })),
        true,
      ),
    ).toBe('ok')
  })

  test('a model list over the limit counts as unreachable, declared or not', async () => {
    for (const big of [watched({ 'content-length': '100000000' }), watched({}, new Uint8Array(1024 * 1024))]) {
      expect(await probe('openai', BASE, undefined, big.fetch)).toBe('connection_unreachable')
      expect(big.seen.cancelled).toBe(1)
    }
  })
})
