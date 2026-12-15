import { expect } from 'bun:test'
import { until } from '../support/helpers'
import { SID_A } from '../support/sessions'
import { eachStore } from '../support/stores'
import {
  askHook,
  awaiting,
  firstAskId,
  interactRig,
  messagesWith,
  multi,
  noticeCodes,
  permissionBlock,
  permissionRequest,
  settle,
  single,
  started,
} from './support'
import type { InteractRig } from './support'

const verdict = (r: InteractRig, permissionId: string, v: 'allow' | 'deny') =>
  r.interactions.actions['permission.verdict']?.({ type: 'permission.verdict', permissionId, verdict: v })

const pick = (r: InteractRig, askId: string, index: number, option: number) =>
  r.interactions.actions['question.pick']?.({ type: 'question.pick', askId, index, option })

const toggle = (r: InteractRig, askId: string, index: number, option: number) =>
  r.interactions.actions['question.toggle']?.({ type: 'question.toggle', askId, index, option })

const submit = (r: InteractRig, askId: string, index: number) => r.interactions.actions['question.submit']?.({ type: 'question.submit', askId, index })

const back = async (r: InteractRig, over: Record<string, unknown> = {}) => {
  r.connect('mac', [awaiting('t1', SID_A, { status: 'awaiting_permission' })], over, { verdict: () => undefined, answerQuestion: () => ({ result: 'sent' }) })
  await until(() => r.links.isOnline('mac'))
  await until(() => r.session('t1@mac').connected)
  await settle(r)
}

eachStore('restart keeps open interactions: an open permission and a half-answered question stay answerable after the machine reconnects', async (env) => {
  const first = await started(env, awaiting('t1'))
  await first.flow.onPermission(first.session('t1@mac'), permissionRequest('r1'))
  expect(await askHook(first, 't1', [single, multi])).toEqual({})
  await settle(first)
  const askId = await firstAskId(first, 't1@mac')
  const { permissionId } = await permissionBlock(first, 't1@mac')
  await pick(first, askId, 0, 1)
  const conversation = first.conversation('t1@mac')
  await first.store.close()

  const again = await interactRig(env)
  expect((await again.store.interactions.all()).map((row) => row.kind).sort()).toEqual(['ask', 'permission'])
  expect(await verdict(again, permissionId, 'allow')).toEqual({ ok: false, code: 'offline' })
  expect(await permissionBlock(again, conversation)).toMatchObject({ state: 'open' })
  await toggle(again, askId, 1, 0)
  await toggle(again, askId, 1, 2)
  expect(await submit(again, askId, 1)).toEqual({ ok: true })
  expect(await noticeCodes(again, conversation)).toEqual(['ask_queued'])
  expect(again.commands('mac', 'answerQuestion')).toEqual([])

  again.connect(
    'mac',
    [awaiting('t1', SID_A, { status: 'awaiting_permission' })],
    { permissions: [{ tag: 't1', request: permissionRequest('r1') }] },
    {
      verdict: () => undefined,
      answerQuestion: () => ({ result: 'sent' }),
    },
  )
  await until(() => again.commands('mac', 'answerQuestion').length === 1)
  await settle(again)
  expect(again.commands('mac', 'answerQuestion')[0]?.args.picks).toEqual([{ option: 1 }, { options: [0, 2] }])
  expect(await noticeCodes(again, conversation)).toEqual(['ask_queued', 'answered_remotely'])
  expect(await messagesWith(again, conversation, 'permission')).toHaveLength(1)
  expect(await verdict(again, permissionId, 'allow')).toEqual({ ok: true })
  expect(again.commands('mac', 'verdict')).toEqual([{ name: 'verdict', args: { tag: 't1', requestId: 'r1', behavior: 'allow' } }])
  expect(await permissionBlock(again, conversation)).toMatchObject({ state: 'allowed' })
  expect(await again.store.interactions.all()).toEqual([])
})

eachStore('after a restart a reconnected machine answers a restored question right away', async (env) => {
  const first = await started(env, awaiting('t1'))
  await askHook(first, 't1', [single])
  await settle(first)
  const askId = await firstAskId(first, 't1@mac')
  const conversation = first.conversation('t1@mac')
  await first.store.close()
  const again = await interactRig(env)
  await back(again)
  expect(await pick(again, askId, 0, 0)).toEqual({ ok: true })
  expect(again.commands('mac', 'answerQuestion')).toHaveLength(1)
  expect(await noticeCodes(again, conversation)).toEqual(['answered_remotely'])
})

eachStore('after a restart a session the machine no longer reports closes its restored interactions', async (env) => {
  const first = await started(env, awaiting('t1'))
  await first.flow.onPermission(first.session('t1@mac'), permissionRequest('r1'))
  await askHook(first, 't1', [single])
  await settle(first)
  const askId = await firstAskId(first, 't1@mac')
  const conversation = first.conversation('t1@mac')
  await first.store.close()
  const again = await interactRig(env)
  again.connect('mac', [], {}, { verdict: () => undefined, answerQuestion: () => ({ result: 'sent' }) })
  await until(async () => (await again.store.interactions.all()).length === 0)
  await settle(again)
  expect(await permissionBlock(again, conversation)).toMatchObject({ state: 'closed', note: 'session_ended' })
  expect(await noticeCodes(again, conversation)).toEqual(['session_ended'])
  expect(await pick(again, askId, 0, 0)).toEqual({ ok: false, code: 'action_stale' })
  expect(again.commands('mac', 'answerQuestion')).toEqual([])
  expect((await messagesWith(again, conversation, 'question')).flatMap((m) => m.actions)).toEqual([])
})

eachStore('after a restart a present session whose hello does not list the permission closes it as answered in the terminal', async (env) => {
  const first = await started(env, awaiting('t1'))
  await first.flow.onPermission(first.session('t1@mac'), permissionRequest('r1'))
  await settle(first)
  const conversation = first.conversation('t1@mac')
  await first.store.close()
  const again = await interactRig(env)
  await back(again, { permissions: [] })
  await until(async () => (await again.store.interactions.all()).length === 0)
  await settle(again)
  expect(await permissionBlock(again, conversation)).toMatchObject({ state: 'closed', note: 'answered_in_terminal' })
})

eachStore('after a restart a present session whose hello still lists the permission keeps it open', async (env) => {
  const first = await started(env, awaiting('t1'))
  await first.flow.onPermission(first.session('t1@mac'), permissionRequest('r1'))
  await settle(first)
  const conversation = first.conversation('t1@mac')
  await first.store.close()
  const again = await interactRig(env)
  await back(again, { permissions: [{ tag: 't1', request: permissionRequest('r1') }] })
  await Bun.sleep(50)
  expect(await permissionBlock(again, conversation)).toMatchObject({ state: 'open' })
  expect(await again.store.interactions.all()).toHaveLength(1)
})

eachStore('after a restart a session that comes back ended closes its restored interactions', async (env) => {
  const first = await started(env, awaiting('t1'))
  await first.flow.onPermission(first.session('t1@mac'), permissionRequest('r1'))
  await askHook(first, 't1', [single])
  await settle(first)
  const conversation = first.conversation('t1@mac')
  await first.store.close()
  const again = await interactRig(env)
  await again.start('mac', [awaiting('t1', SID_A, { status: 'ended', connected: false })])
  await until(async () => (await again.store.interactions.all()).length === 0)
  await settle(again)
  expect(await permissionBlock(again, conversation)).toMatchObject({ state: 'closed', note: 'session_ended' })
  expect(await noticeCodes(again, conversation)).toEqual(['session_ended'])
})

eachStore('answered interactions are not restored', async (env) => {
  const first = await started(env, awaiting('t1'))
  await first.flow.onPermission(first.session('t1@mac'), permissionRequest('r1'))
  await askHook(first, 't1', [single])
  await settle(first)
  await verdict(first, (await permissionBlock(first, 't1@mac')).permissionId, 'deny')
  await pick(first, await firstAskId(first, 't1@mac'), 0, 0)
  await first.store.close()
  const again = await interactRig(env)
  expect(await again.store.interactions.all()).toEqual([])
})

eachStore('a permission with options keeps them across a restart and a re-announce, and the chosen option id still reaches the agent', async (env) => {
  const options = [
    { optionId: 'a1', name: 'Allow', kind: 'allow_once' as const },
    { optionId: 'a2', name: 'Allow always', kind: 'allow_always' as const },
    { optionId: 'r1', name: 'Reject', kind: 'reject_once' as const },
  ]
  const first = await started(env, awaiting('t1'))
  await first.flow.onPermission(first.session('t1@mac'), permissionRequest('r1', { options }))
  await settle(first)
  const { permissionId } = await permissionBlock(first, 't1@mac')
  const conversation = first.conversation('t1@mac')
  await first.store.close()

  const again = await interactRig(env)
  again.connect(
    'mac',
    [awaiting('t1', SID_A, { status: 'awaiting_permission' })],
    { permissions: [{ tag: 't1', request: permissionRequest('r1', { options }) }] },
    { verdict: () => undefined, answerQuestion: () => ({ result: 'sent' }) },
  )
  await until(() => again.links.isOnline('mac'))
  await until(() => again.session('t1@mac').connected)
  await settle(again)
  expect(await messagesWith(again, conversation, 'permission')).toHaveLength(1)
  expect(await permissionBlock(again, conversation)).toMatchObject({ state: 'open', options: [options[0], options[2]] })
  expect(await again.interactions.actions['permission.choose']?.({ type: 'permission.choose', permissionId, optionId: 'a1' })).toEqual({ ok: true })
  expect(again.commands('mac', 'verdict')).toEqual([{ name: 'verdict', args: { tag: 't1', requestId: 'r1', behavior: 'allow', optionId: 'a1' } }])
  expect(await permissionBlock(again, conversation)).toMatchObject({ state: 'allowed', chosen: 'Allow' })
})
