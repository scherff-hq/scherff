import { expect } from 'bun:test'
import type { CoreEvent } from '@scherff/sdk'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { controlRig, live } from './support'
import type { ControlRig } from './support'

type Launched = Extract<CoreEvent, { type: 'session.launched' }>

const start = (over: Record<string, unknown> = {}) => ({ type: 'session.start', machineId: 'mac', cwd: '/w/demo', ...over }) as const

async function launched(r: ControlRig): Promise<Launched[]> {
  const all = await r.store.events.after(0, 100_000)
  return all.filter((e): e is Launched => e.type === 'session.launched')
}

const appear = (r: ControlRig, tag: string, cwd = '/w/demo'): void => {
  r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: live(tag, { cwd }) } })
}

eachStore('a launch with a ref reports the conversation of the tag the agent returned once the session appears', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    handlers: {
      launch: () => {
        setTimeout(() => {
          appear(r, 'other')
          appear(r, 'n1')
        }, 20)
        return { tag: 'n1' }
      },
    },
  })
  expect(await r.act(start({ ref: 'ref-1' }))).toEqual({ ok: true })
  await until(async () => (await launched(r)).length === 1)
  const opened = await r.store.conversations.findByTag('mac', 'n1')
  expect(opened).toBeDefined()
  expect(await launched(r)).toMatchObject([{ ref: 'ref-1', conversationId: opened?.id }])
})

eachStore('a session that appears before the agent answers is still matched by its tag', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    handlers: {
      launch: async () => {
        appear(r, 'n1')
        await until(() => r.directory.get('n1@mac')?.conversationId !== undefined)
        return { tag: 'n1' }
      },
    },
  })
  await r.act(start({ ref: 'ref-1' }))
  await until(async () => (await launched(r)).length === 1)
  expect((await launched(r))[0]?.conversationId).toBe(r.directory.get('n1@mac')?.conversationId)
})

eachStore('a failed launch reports the ref without a conversation', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    handlers: {
      launch: () => {
        throw new Error('no tmux')
      },
    },
  })
  await r.act(start({ ref: 'ref-1' }))
  await r.control.settled()
  expect(await launched(r)).toMatchObject([{ ref: 'ref-1' }])
  expect((await launched(r))[0]?.conversationId).toBeUndefined()
})

eachStore('a second launch of the same folder while one is running reports its ref as failed', async (env) => {
  const r = await controlRig(env)
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await r.up('mac', { handlers: { launch: () => held.then(() => ({ tag: 'n1' })) } })
  await r.act(start({ ref: 'first' }))
  await r.act(start({ ref: 'second' }))
  await until(async () => (await launched(r)).some((e) => e.ref === 'second'))
  expect((await launched(r)).find((e) => e.ref === 'second')?.conversationId).toBeUndefined()
  release()
  appear(r, 'n1')
  await until(async () => (await launched(r)).some((e) => e.ref === 'first' && e.conversationId !== undefined))
  expect(r.commands('mac', 'launch')).toHaveLength(1)
})

eachStore('a launch without a ref publishes nothing', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    handlers: {
      launch: () => {
        setTimeout(() => {
          appear(r, 'n1')
        }, 10)
        return { tag: 'n1' }
      },
    },
  })
  await r.act(start())
  await until(() => r.directory.get('n1@mac')?.conversationId !== undefined)
  await r.control.settled()
  expect(await launched(r)).toEqual([])
})
