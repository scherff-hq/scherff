import { describe, expect, test } from 'bun:test'
import type { MirrorEvent } from '@scherff/protocol'
import { UpdateStream } from '../src/acp/updates'
import type { Clock } from '../src/util/clock'

function rig() {
  const timers: (() => void)[] = []
  const clock: Clock = {
    now: () => 0,
    setTimeout: (fn) => timers.push(fn) - 1,
    clearTimeout: (handle) => {
      timers[handle as number] = () => undefined
    },
  }
  const mirrored: MirrorEvent[] = []
  const stream = new UpdateStream({ mirror: (e) => mirrored.push(...e), usage: () => undefined, mode: () => undefined, log: () => undefined }, clock, 10)
  const chunk = (text: string) => {
    stream.handle({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
  }
  const tick = () => {
    for (const fn of timers.splice(0)) fn()
  }
  const texts = () => mirrored.flatMap((e) => (e.kind === 'text' ? [e.text] : []))
  return { stream, chunk, tick, texts }
}

describe('update stream', () => {
  test('a timed flush never cuts inside a code fence', () => {
    const r = rig()
    r.chunk('Intro line\n```bash\nrm -f /a/')
    r.tick()
    expect(r.texts()).toEqual(['Intro line\n'])
    r.chunk('b\n```\n2. next item')
    r.tick()
    expect(r.texts()).toEqual(['Intro line\n', '```bash\nrm -f /a/b\n```\n2. next item'])
  })

  test('text without an open fence is flushed whole on the timer', () => {
    const r = rig()
    r.chunk('plain\n```\ncode\n```\nafter')
    r.tick()
    expect(r.texts()).toEqual(['plain\n```\ncode\n```\nafter'])
  })

  test('a forced flush emits everything even inside an open fence', () => {
    const r = rig()
    r.chunk('```bash\nunfinished')
    r.tick()
    expect(r.texts()).toEqual([])
    r.stream.flush()
    expect(r.texts()).toEqual(['```bash\nunfinished'])
  })
})
