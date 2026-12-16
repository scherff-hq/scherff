import { describe, expect, test } from 'bun:test'
import { chunkUpdate, permissionRequest, thoughtUpdate, usageUpdate, waitUntil } from './support/acp'
import { inboxFile, withAcp } from './support/acp-agent'

const toolCall = (id: string, title: string, extra: object = {}) => ({
  notify: {
    method: 'session/update',
    params: { sessionId: 'fake-session-1', update: { sessionUpdate: 'tool_call', toolCallId: id, title, kind: 'execute', status: 'pending', ...extra } },
  },
})

const toolUpdate = (id: string, status: string, extra: object = {}) => ({
  notify: {
    method: 'session/update',
    params: { sessionId: 'fake-session-1', update: { sessionUpdate: 'tool_call_update', toolCallId: id, status, ...extra } },
  },
})

const textOf = (events: { kind: string; text?: string }[]) => events.filter((e) => e.kind === 'text').map((e) => e.text)

describe('a turn of an ACP session', () => {
  test('mirrors the reply as one flushed text event and ends with Stop carrying the recap', async () => {
    const script = {
      methods: { 'session/prompt': { before: [chunkUpdate('Hel'), chunkUpdate('lo '), chunkUpdate('there')], result: { stopReason: 'end_turn' } } },
    }
    await withAcp(script, {}, async (rig) => {
      const tag = await rig.launch()
      expect((await rig.command('inbound', { tag, text: 'say hi' })).ok).toBe(true)
      await rig.untilHook('Stop')
      expect(rig.hooks('UserPromptSubmit')[0]?.hook.prompt).toBe('say hi')
      expect(textOf(rig.mirrored())).toEqual(['Hello there'])
      const stop = rig.hooks('Stop')[0]
      expect(stop?.recap).toEqual({ prompt: 'say hi', reply: 'Hello there' })
      expect(stop?.session?.status).toBe('idle')
      expect(rig.hooks('UserPromptSubmit')[0]?.session?.status).toBe('busy')
    })
  })

  test('flushes buffered text on a timer while the turn is still running', async () => {
    const script = { methods: { 'session/prompt': { before: [chunkUpdate('partial')], hang: true } } }
    await withAcp(script, { config: { acp: { flushMs: 40, killMs: 400 } } }, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await waitUntil(() => textOf(rig.mirrored()).length === 1)
      expect(textOf(rig.mirrored())).toEqual(['partial'])
      expect(rig.hooks('Stop')).toHaveLength(0)
    })
  })

  test('flushes text before a tool call and mirrors the tool result', async () => {
    const script = {
      methods: {
        'session/prompt': {
          before: [
            chunkUpdate('looking'),
            toolCall('t1', 'Run ls', { locations: [{ path: '/x/demo' }] }),
            toolUpdate('t1', 'completed', { content: [{ type: 'content', content: { type: 'text', text: 'a.txt' } }] }),
            toolCall('t2', 'Edit file'),
            toolUpdate('t2', 'failed', { content: [{ type: 'content', content: { type: 'text', text: 'denied' } }] }),
            chunkUpdate('done'),
          ],
        },
      },
    }
    await withAcp(script, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await rig.untilHook('Stop')
      const kinds = rig.mirrored().map((e) => e.kind)
      expect(kinds).toEqual(['text', 'tool_call', 'tool_result', 'tool_call', 'tool_result', 'text'])
      const events = rig.mirrored()
      expect(events[1]).toMatchObject({ kind: 'tool_call', id: 't1', tool: 'Run ls' })
      expect(events[2]).toMatchObject({ kind: 'tool_result', id: 't1', tool: 'Run ls', output: 'a.txt', isError: false })
      expect(events[4]).toMatchObject({ kind: 'tool_result', id: 't2', output: 'denied', isError: true })
    })
  })

  test('renders diff content of a tool result as text', async () => {
    const script = {
      methods: {
        'session/prompt': {
          before: [toolCall('t1', 'Edit'), toolUpdate('t1', 'completed', { content: [{ type: 'diff', path: '/x/a.ts', oldText: null, newText: 'new body' }] })],
        },
      },
    }
    await withAcp(script, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await rig.untilHook('Stop')
      const result = rig.mirrored().find((e) => e.kind === 'tool_result')
      expect(result).toMatchObject({ kind: 'tool_result' })
      expect(result?.kind === 'tool_result' ? result.output : '').toContain('/x/a.ts')
      expect(result?.kind === 'tool_result' ? result.output : '').toContain('new body')
    })
  })

  test('drops the mode update text and plan updates', async () => {
    const plan = { notify: { method: 'session/update', params: { sessionId: 'fake-session-1', update: { sessionUpdate: 'plan', entries: [] } } } }
    const script = { methods: { 'session/prompt': { before: [chunkUpdate('[MODE_UPDATE] default'), plan, chunkUpdate('answer')] } } }
    await withAcp(script, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await rig.untilHook('Stop')
      expect(rig.mirrored()).toEqual([{ kind: 'text', text: 'answer' }])
    })
  })

  test('buffers thoughts into a thought event before the reply and drops retry notices', async () => {
    const script = {
      methods: {
        'session/prompt': { before: [thoughtUpdate('[Retry 1/3] overloaded'), thoughtUpdate('think '), chunkUpdate('answer'), thoughtUpdate('more')] },
      },
    }
    await withAcp(script, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await rig.untilHook('Stop')
      expect(rig.mirrored()).toEqual([
        { kind: 'thought', text: 'think more' },
        { kind: 'text', text: 'answer' },
      ])
      expect(rig.hooks('Stop')[0]?.recap?.reply).toBe('answer')
    })
  })

  test('a usage update sets the context of the session', async () => {
    const script = { methods: { 'session/prompt': { before: [usageUpdate(1200, 32000)] } } }
    await withAcp(script, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await rig.untilHook('Stop')
      expect(rig.hooks('Stop')[0]?.session).toMatchObject({ contextUsed: 1200, contextLimit: 32000, provider: 'gemini' })
    })
  })

  test('a stop reason other than end_turn or cancelled is reported on Stop', async () => {
    const script = { methods: { 'session/prompt': { result: { stopReason: 'max_turn_requests' } } } }
    await withAcp(script, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await rig.untilHook('Stop')
      expect(rig.hooks('Stop')[0]?.hook).toMatchObject({ stop_reason: 'max_turn_requests' })
    })
  })

  test('a prompt error ends the turn with an error on Stop and keeps the session open', async () => {
    const script = { methods: { 'session/prompt': [{ error: { code: 429, message: 'Rate limit exceeded.' } }, { result: { stopReason: 'end_turn' } }] } }
    await withAcp(script, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'one' })
      await rig.untilHook('Stop')
      expect(rig.hooks('Stop')[0]?.hook).toMatchObject({ stop_reason: 'error', error: 'Rate limit exceeded.' })
      await rig.command('inbound', { tag, text: 'two' })
      await rig.untilHook('Stop', 2)
      expect(rig.hooks('SessionEnd')).toHaveLength(0)
    })
  })

  test('a prompt that exceeds promptTimeoutMs is cancelled and ends the turn', async () => {
    const script = { methods: { 'session/prompt': { hang: true } } }
    await withAcp(script, { provider: { promptTimeoutMs: 150 } }, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'slow' })
      await rig.untilHook('Stop')
      expect(rig.hooks('Stop')[0]?.hook).toMatchObject({ stop_reason: 'timeout' })
      await waitUntil(() => rig.fake.notifications('session/cancel').length === 1)
      expect(rig.fake.notifications('session/cancel')).toHaveLength(1)
    })
  })

  test('refuses an inbound while a turn runs and for a tag it does not own', async () => {
    const script = { methods: { 'session/prompt': { hang: true } } }
    await withAcp(script, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'one' })
      const busy = await rig.command('inbound', { tag, text: 'two' })
      expect(busy.ok).toBe(false)
      const none = await rig.command('inbound', { tag: 'nope', text: 'x' })
      expect(none).toMatchObject({ ok: false, error: { code: 'session_not_connected' } })
    })
  })

  test('sends an uploaded image as an image block and another file as a resource link', async () => {
    await withAcp({}, {}, async (rig) => {
      const tag = await rig.launch()
      const image = inboxFile(rig.run.home, 'pic.png', 'PNGDATA')
      const doc = inboxFile(rig.run.home, 'notes.txt', 'hello')
      await rig.command('inbound', { tag, text: `Sent an image: ${image}\nCaption: look` })
      await rig.untilHook('Stop')
      await rig.command('inbound', { tag, text: `Sent a file: ${doc}` })
      await rig.untilHook('Stop', 2)
      const [first, second] = rig.fake.requests('session/prompt').map((r) => (r.params as { prompt: Record<string, unknown>[] }).prompt)
      expect(first?.[0]?.text).toStartWith('[message delivered at ')
      expect(second?.[0]?.text).toStartWith('[message delivered at ')
      expect(first?.[1]).toMatchObject({ type: 'image', mimeType: 'image/png', data: Buffer.from('PNGDATA').toString('base64') })
      expect(first?.[2]).toEqual({ type: 'text', text: 'look' })
      expect(second?.[1]).toMatchObject({ type: 'resource_link', uri: `file://${doc}` })
    })
  })

  test('a path outside the inbox stays plain text', async () => {
    await withAcp({}, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'Sent a file: /etc/hosts' })
      await rig.untilHook('Stop')
      const prompt = (rig.fake.requests('session/prompt')[0]?.params as { prompt: { type: string; text?: string }[] }).prompt
      expect(prompt[0]?.text).toStartWith('[message delivered at ')
      expect(prompt.slice(1)).toEqual([{ type: 'text', text: 'Sent a file: /etc/hosts' }])
    })
  })

  test('every prompt starts with a block saying when the message was delivered', async () => {
    await withAcp({}, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'what time is it' })
      await rig.untilHook('Stop')
      const prompt = (rig.fake.requests('session/prompt')[0]?.params as { prompt: { type: string; text: string }[] }).prompt
      expect(prompt).toHaveLength(2)
      expect(prompt[0]?.type).toBe('text')
      expect(prompt[0]?.text).toMatch(
        /^\[message delivered at \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2} \(\S+\); use as the current time when it arrived\]$/,
      )
      expect(prompt[1]).toEqual({ type: 'text', text: 'what time is it' })
      expect(rig.hooks('UserPromptSubmit')[0]?.hook.prompt).toBe('what time is it')
    })
  })
})

describe('permissions of an ACP session', () => {
  const asking = (kinds?: string[]) => ({ methods: { 'session/prompt': { before: [permissionRequest(kinds)] } } })

  test('the request reaches the hub with the provider options and the chosen option id goes back', async () => {
    await withAcp(asking(['allow_once', 'allow_always', 'reject_once']), {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await waitUntil(() => rig.permissions().length === 1)
      const request = rig.permissions()[0]
      expect(request).toMatchObject({ tool_name: 'execute', description: 'Run ls' })
      expect(request?.options?.map((o) => o.optionId)).toEqual(['allow_once', 'allow_always', 'reject_once'])
      expect((await rig.command('verdict', { tag, requestId: request?.request_id, behavior: 'allow', optionId: 'allow_once' })).ok).toBe(true)
      await rig.untilHook('Stop')
      const answers = rig.fake.log().filter((e) => e.kind === 'response')
      expect(answers).toHaveLength(1)
      expect(answers[0]?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'allow_once' } })
    })
  })

  test('a verdict without an option id picks the first once option of that behavior', async () => {
    await withAcp(asking(['allow_always', 'allow_once', 'reject_always', 'reject_once']), {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await waitUntil(() => rig.permissions().length === 1)
      await rig.command('verdict', { tag, requestId: rig.permissions()[0]?.request_id, behavior: 'deny' })
      await rig.untilHook('Stop')
      expect(rig.fake.log().find((e) => e.kind === 'response')?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'reject_once' } })
    })
  })

  test('an allow verdict is refused and nothing is answered when the request offers no allow once', async () => {
    await withAcp(asking(['allow_always', 'reject_always']), {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await waitUntil(() => rig.permissions().length === 1)
      const requestId = rig.permissions()[0]?.request_id
      expect(await rig.command('verdict', { tag, requestId, behavior: 'allow' })).toMatchObject({ ok: false, error: { code: 'invalid_command' } })
      expect(rig.fake.log().filter((e) => e.kind === 'response')).toHaveLength(0)
      expect((await rig.command('verdict', { tag, requestId, behavior: 'deny' })).ok).toBe(true)
      await rig.untilHook('Stop')
      expect(rig.fake.log().find((e) => e.kind === 'response')?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'reject_always' } })
    })
  })

  test('a deny verdict with no reject option at all is answered cancelled', async () => {
    await withAcp(asking(['allow_once']), {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await waitUntil(() => rig.permissions().length === 1)
      await rig.command('verdict', { tag, requestId: rig.permissions()[0]?.request_id, behavior: 'deny' })
      await rig.untilHook('Stop')
      expect(rig.fake.log().find((e) => e.kind === 'response')?.result).toEqual({ outcome: { outcome: 'cancelled' } })
    })
  })

  test('a second verdict for the same request is ignored without an error', async () => {
    await withAcp(asking(), {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await waitUntil(() => rig.permissions().length === 1)
      const requestId = rig.permissions()[0]?.request_id
      await rig.command('verdict', { tag, requestId, behavior: 'allow', optionId: 'allow_once' })
      const again = await rig.command('verdict', { tag, requestId, behavior: 'deny', optionId: 'reject_once' })
      expect(again.ok).toBe(true)
      await rig.untilHook('Stop')
      expect(rig.fake.log().filter((e) => e.kind === 'response')).toHaveLength(1)
    })
  })

  test('an option id the request did not offer is refused and nothing is answered', async () => {
    await withAcp(asking(), {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await waitUntil(() => rig.permissions().length === 1)
      const bad = await rig.command('verdict', { tag, requestId: rig.permissions()[0]?.request_id, behavior: 'allow', optionId: 'proceed_always' })
      expect(bad).toMatchObject({ ok: false, error: { code: 'invalid_command' } })
      expect(rig.fake.log().filter((e) => e.kind === 'response')).toHaveLength(0)
    })
  })
})
