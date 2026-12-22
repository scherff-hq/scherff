import { describe, expect } from 'bun:test'
import { eachStore } from '../support/stores'
import { manualClock } from '../support/manual-clock'
import { withModel } from '../support/model-rig'
import { post, service } from '../support/model-service'

const PING = 'event: ping\ndata: {"type":"ping"}\n\n'
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 100))
const errorOf = (type: string, text: string) => ({ type: 'error', error: { type, message: text } })
const local = { kind: 'openai' as const, wire: 'messages' as const, baseUrl: (url: string) => `${url}/v1` }
const ASK = { model: 'm', max_tokens: 7, messages: [{ role: 'user', content: 'hello' }] }
const STREAM = { ...ASK, stream: true }

const OVERFLOW = 'request (439792 tokens) exceeds the available context size (196608 tokens), try increasing it'
const overflow = () =>
  Response.json(
    { error: { code: 400, message: OVERFLOW, type: 'exceed_context_size_error', n_prompt_tokens: 439792, n_ctx: 196608 } },
    { status: 400, headers: { 'retry-after': '3' } },
  )
const TOO_LONG = errorOf('invalid_request_error', `prompt is too long: ${OVERFLOW}`)

describe('a prompt that is too long for a service that speaks Claude messages', () => {
  eachStore('is told to Claude Code in the words it knows', async (env) => {
    const up = service(overflow)
    await withModel(env, { ...local, proxy: { fetch: up.fetch } }, async (rig) => {
      for (const path of ['v1/messages', 'v1/messages/count_tokens']) {
        for (const body of [ASK, STREAM]) {
          const res = await rig.call(rig.tokens.mac, path, post(body))
          expect(res.status).toBe(400)
          expect(res.headers.get('content-type')).toContain('application/json')
          expect(res.headers.get('retry-after')).toBe('3')
          expect(await res.json()).toEqual(TOO_LONG)
        }
      }
    })
  })

  eachStore('is told the same way after pings have begun', async (env) => {
    const clock = manualClock()
    let resolve: (response: Response) => void = () => undefined
    const up = service(() => new Promise<Response>((done) => (resolve = done)))
    await withModel(env, { ...local, proxy: { fetch: up.fetch, clock } }, async (rig) => {
      const pending = rig.call(rig.tokens.mac, 'v1/messages', post(STREAM))
      await tick()
      clock.advance(20_000)
      const reader = (await pending).body?.getReader()
      const read = async () => new TextDecoder().decode((await reader?.read())?.value)
      expect(await read()).toBe(PING)
      resolve(overflow())
      expect(await read()).toBe(`event: error\ndata: ${JSON.stringify(TOO_LONG)}\n\n`)
      expect((await reader?.read())?.done).toBe(true)
    })
  })

  eachStore('leaves an anthropic connection answer as it was', async (env) => {
    const up = service(overflow)
    await withModel(env, { proxy: { fetch: up.fetch } }, async (rig) => {
      const res = await rig.call(rig.tokens.mac, 'v1/messages', post(ASK))
      expect(await res.json()).toMatchObject({ error: { type: 'exceed_context_size_error', message: OVERFLOW } })
    })
  })
})
