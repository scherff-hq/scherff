import { expect } from 'bun:test'
import type { CommandHandlers } from '@scherff/protocol'
import type { Block } from '@scherff/sdk'
import { COMPUTER_USE_NOTICE_DELAY_MS } from '../../src/index'
import { noop, until } from '../support/helpers'
import { manualClock } from '../input/support'
import { SID_A, SID_B } from '../support/sessions'
import { eachStore } from '../support/stores'
import { snap } from '../flow/support'
import {
  askHook,
  awaiting,
  blocksOfType,
  dropped,
  firstAskId,
  interactRig,
  messagesWith,
  multi,
  noticeCodes,
  PANE,
  questionBlocks,
  settle,
  single,
  started,
} from './support'
import type { InteractRig, QuestionInput } from './support'
import type { StoreEnv } from '../support/stores'

const pick = (r: InteractRig, askId: string, index: number, option: number) =>
  r.interactions.actions['question.pick']?.({ type: 'question.pick', askId, index, option })

const toggle = (r: InteractRig, askId: string, index: number, option: number) =>
  r.interactions.actions['question.toggle']?.({ type: 'question.toggle', askId, index, option })

const submit = (r: InteractRig, askId: string, index: number) => r.interactions.actions['question.submit']?.({ type: 'question.submit', askId, index })

const second: QuestionInput = { question: 'Name?', options: [{ label: 'x' }], multiSelect: false }

const posted = async (r: InteractRig, questions: QuestionInput[], tag = 't1', key = 't1@mac') => {
  expect(await askHook(r, tag, questions)).toEqual({})
  await settle(r)
  return { askId: await firstAskId(r, key), blocks: await questionBlocks(r, key) }
}

const lastQuestion = async (r: InteractRig, index: number): Promise<Extract<Block, { type: 'question' }>> => {
  const block = (await questionBlocks(r, 't1@mac')).filter((b) => b.index === index).at(-1)
  if (block === undefined) throw new Error('no question block')
  return block
}

const rows = (r: InteractRig) => r.store.interactions.all()

const modeCase = async (env: StoreEnv, mode: 'desk' | 'away') => {
  const r = await started(env, awaiting('t1'))
  await r.store.settings.setMode(mode)
  expect(await askHook(r, 't1', [single, multi])).toEqual({})
  await settle(r)
  const messages = await messagesWith(r, 't1@mac', 'question')
  expect(messages).toHaveLength(2)
  expect(messages.map((m) => m.notify)).toEqual([mode === 'away', mode === 'away'])
  expect(messages[0]?.author).toEqual({ kind: 'session' })
  const askId = await firstAskId(r, 't1@mac')
  expect(messages[0]?.blocks).toEqual([
    {
      type: 'question',
      askId,
      index: 0,
      question: single.question,
      header: 'Pick one',
      options: single.options,
      multiSelect: false,
      preview: '',
      selected: [],
    },
  ])
  expect(messages[0]?.actions.map((row) => row.map((b) => b.label))).toEqual([[{ text: 'A' }], [{ text: 'B' }]])
  expect(messages[0]?.actions.flat().map((b) => b.action)).toEqual([
    { type: 'question.pick', askId, index: 0, option: 0 },
    { type: 'question.pick', askId, index: 0, option: 1 },
  ])
  expect(messages[1]?.actions.map((row) => row.map((b) => b.label))).toEqual([[{ text: 'A' }], [{ text: 'B' }], [{ text: 'C' }], [{ code: 'button_submit' }]])
  expect(messages[1]?.actions.flat().map((b) => b.action)).toEqual([
    { type: 'question.toggle', askId, index: 1, option: 0 },
    { type: 'question.toggle', askId, index: 1, option: 1 },
    { type: 'question.toggle', askId, index: 1, option: 2 },
    { type: 'question.submit', askId, index: 1 },
  ])
  expect(r.commands('mac', 'answerQuestion')).toEqual([])
}

eachStore('desk mode returns at once and posts silent questions with buttons', (env) => modeCase(env, 'desk'))

eachStore('away mode returns at once and posts loud questions with buttons', (env) => modeCase(env, 'away'))

const computerUseCase = async (env: StoreEnv, mode: 'desk' | 'away', skill: string) => {
  const clock = manualClock()
  const r = await interactRig(env, { clock })
  await r.start('mac', [awaiting('t1')])
  await r.store.settings.setMode(mode)
  await r.hook('mac', 't1', 'PreToolUse', { tool_name: 'Skill', tool_input: { skill } }, awaiting('t1'))
  await settle(r)
  expect(await noticeCodes(r, 't1@mac')).toEqual([])
  clock.advance(COMPUTER_USE_NOTICE_DELAY_MS)
  await settle(r)
  const messages = await messagesWith(r, 't1@mac', 'notice')
  expect(messages.map((m) => [m.blocks, m.notify])).toEqual([[[{ type: 'notice', code: 'needs_terminal' }], mode === 'away']])
}

const computerUseSettled = async (env: StoreEnv, event: 'PostToolUse' | 'Stop') => {
  const clock = manualClock()
  const r = await interactRig(env, { clock })
  await r.start('mac', [awaiting('t1')])
  await r.hook('mac', 't1', 'PreToolUse', { tool_name: 'Skill', tool_input: { skill: 'computer-use' } }, awaiting('t1'))
  await r.hook('mac', 't1', event, {}, awaiting('t1'))
  clock.advance(COMPUTER_USE_NOTICE_DELAY_MS * 2)
  await settle(r)
  expect(await noticeCodes(r, 't1@mac')).not.toContain('needs_terminal')
}

eachStore('the computer-use notice is cancelled when the tool call finishes', (env) => computerUseSettled(env, 'PostToolUse'))

eachStore('the computer-use notice is cancelled when the turn stops', (env) => computerUseSettled(env, 'Stop'))

eachStore('the computer-use skill posts a silent notice in desk mode', (env) => computerUseCase(env, 'desk', 'computer-use'))

eachStore('the computer-use skill posts a loud notice in away mode, also with a plugin prefix', (env) =>
  computerUseCase(env, 'away', 'anthropic-skills:computer-use'),
)

eachStore('other skills post no notice', async (env) => {
  const r = await started(env, awaiting('t1'))
  await r.hook('mac', 't1', 'PreToolUse', { tool_name: 'Skill', tool_input: { skill: 'commit' } }, awaiting('t1'))
  await settle(r)
  expect(await noticeCodes(r, 't1@mac')).toEqual([])
})

eachStore('a session without a pane shows the question with a note and no buttons, and typed text is refused', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A }))
  expect(await askHook(r, 't1', [single], { session: snap('t1', { sessionId: SID_A, status: 'awaiting_answer' }) })).toEqual({})
  await settle(r)
  const [message] = await messagesWith(r, 't1@mac', 'question')
  expect(message?.blocks.map((b) => b.type)).toEqual(['question', 'notice'])
  expect(message?.blocks[1]).toEqual({ type: 'notice', code: 'ask_no_pane' })
  expect(message?.actions).toEqual([])
  expect(await r.send('t1@mac', 'B')).toEqual({ ok: false, code: 'awaiting_answer' })
  expect(r.commands('mac', 'answerQuestion')).toEqual([])
  expect(await rows(r)).toEqual([])
})

eachStore('answers from the phone are typed into the terminal once every question is answered', async (env) => {
  const r = await started(env, awaiting('t1'))
  const { askId } = await posted(r, [single, multi])
  expect(await pick(r, askId, 0, 1)).toEqual({ ok: true })
  expect(await lastQuestion(r, 0)).toMatchObject({ answer: 'B', selected: [1] })
  expect((await messagesWith(r, 't1@mac', 'question'))[0]?.actions).toEqual([])
  expect(r.commands('mac', 'answerQuestion')).toEqual([])
  expect(await toggle(r, askId, 1, 0)).toEqual({ ok: true })
  expect(await toggle(r, askId, 1, 2)).toEqual({ ok: true })
  expect(await lastQuestion(r, 1)).toMatchObject({ selected: [0, 2] })
  expect(r.commands('mac', 'answerQuestion')).toEqual([])
  expect(await submit(r, askId, 1)).toEqual({ ok: true })
  expect(r.commands('mac', 'answerQuestion')).toEqual([
    {
      name: 'answerQuestion',
      args: {
        tag: 't1',
        questions: [
          { question: single.question, header: 'Pick one', options: single.options, multiSelect: false },
          { question: multi.question, options: multi.options, multiSelect: true },
        ],
        picks: [{ option: 1 }, { options: [0, 2] }],
      },
    },
  ])
  expect(await lastQuestion(r, 1)).toMatchObject({ answer: 'A, C', selected: [0, 2] })
  expect(await noticeCodes(r, 't1@mac')).toEqual(['answered_remotely'])
  expect(r.session('t1@mac').status).toBe('busy')
  expect(await rows(r)).toEqual([])
  const before = (await r.all('t1@mac')).length
  expect(await pick(r, askId, 0, 0)).toEqual({ ok: false, code: 'action_stale' })
  await r.hook('mac', 't1', 'PostToolUse', { tool_name: 'AskUserQuestion' }, snap('t1', { sessionId: SID_A, status: 'busy', pane: PANE }))
  await settle(r)
  expect((await r.all('t1@mac')).length).toBe(before)
  expect(r.commands('mac', 'answerQuestion')).toHaveLength(1)
})

eachStore('a toggled option can be toggled off, submit needs a selection and the wrong kind of tap is stale', async (env) => {
  const r = await started(env, awaiting('t1'))
  const { askId } = await posted(r, [multi, single])
  expect(await submit(r, askId, 0)).toEqual({ ok: false, code: 'action_stale' })
  await toggle(r, askId, 0, 1)
  await toggle(r, askId, 0, 1)
  expect(await lastQuestion(r, 0)).toMatchObject({ selected: [] })
  expect(await pick(r, askId, 0, 1)).toEqual({ ok: false, code: 'action_stale' })
  expect(await toggle(r, askId, 1, 0)).toEqual({ ok: false, code: 'action_stale' })
  expect(await pick(r, askId, 1, 7)).toEqual({ ok: false, code: 'action_stale' })
  expect(await pick(r, askId, 5, 0)).toEqual({ ok: false, code: 'action_stale' })
  expect(await pick(r, '01JZZZZZZZZZZZZZZZZZZZZZZZ', 0, 0)).toEqual({ ok: false, code: 'action_stale' })
  expect(r.commands('mac', 'answerQuestion')).toEqual([])
})

eachStore('typed text answers the first unanswered question', async (env) => {
  const r = await started(env, awaiting('t1'))
  const { askId } = await posted(r, [single, second])
  await pick(r, askId, 0, 0)
  expect(r.commands('mac', 'answerQuestion')).toEqual([])
  expect(await r.send('t1@mac', 'Scherff')).toMatchObject({ ok: true })
  expect(r.commands('mac', 'answerQuestion')[0]?.args.picks).toEqual([{ option: 0 }, { text: 'Scherff' }])
  expect(await lastQuestion(r, 1)).toMatchObject({ answer: 'Scherff' })
  expect(await rows(r)).toEqual([])
})

eachStore('a question with previews refuses typed text and stays open', async (env) => {
  const r = await started(env, awaiting('t1'))
  const withPreview: QuestionInput = {
    question: 'Layout?',
    options: [
      { label: 'one', preview: 'AAA' },
      { label: 'two', preview: 'BBB' },
    ],
    multiSelect: false,
  }
  await posted(r, [withPreview])
  expect((await lastQuestion(r, 0)).preview).toBe('AAA\n\nBBB')
  expect(await r.send('t1@mac', 'one')).toEqual({ ok: false, code: 'pick_option' })
  expect(r.commands('mac', 'answerQuestion')).toEqual([])
  expect(await rows(r)).toHaveLength(1)
})

const results: [string, CommandHandlers['answerQuestion'], string, boolean][] = [
  ['typing', () => ({ result: 'typing' }), 'ask_typing', false],
  ['closed', () => ({ result: 'closed' }), 'answered_in_terminal', false],
  ['stuck', () => ({ result: 'stuck' }), 'ask_not_delivered', true],
  ['missing', () => ({ result: 'missing' }), 'ask_missing', true],
  ['moved', () => ({ result: 'moved' }), 'ask_moved', true],
  ['no-pane', () => ({ result: 'no-pane' }), 'ask_no_pane', false],
  [
    'an error',
    () => {
      throw new Error('link down')
    },
    'ask_not_delivered',
    false,
  ],
]

for (const [name, answerQuestion, note, screen] of results) {
  eachStore(`typing result ${name} is shown as ${note}${screen ? ' and brings the terminal screen' : ''}`, async (env) => {
    const r = await started(env, awaiting('t1'), answerQuestion === undefined ? {} : { answerQuestion })
    const { askId } = await posted(r, [single])
    await pick(r, askId, 0, 1)
    expect(await noticeCodes(r, 't1@mac')).toEqual([note])
    expect(await blocksOfType(r, 't1@mac', 'screen')).toEqual(screen ? [{ type: 'screen', text: 'screen text' }] : [])
    expect(r.commands('mac', 'terminal')).toEqual(screen ? [{ name: 'terminal', args: { tag: 't1', screen: true } }] : [])
    expect(await rows(r)).toEqual([])
  })
}

eachStore('a sleeping machine keeps the question; an answer waits and is typed when the machine is back', async (env) => {
  const r = await started(env, awaiting('t1'))
  const { askId } = await posted(r, [single])
  await dropped(r)
  await until(async () => (await noticeCodes(r, 't1@mac')).includes('ask_offline'))
  expect(await noticeCodes(r, 't1@mac')).toEqual(['ask_offline'])
  expect((await messagesWith(r, 't1@mac', 'question'))[0]?.actions).toHaveLength(2)
  expect(await pick(r, askId, 0, 1)).toEqual({ ok: true })
  expect(await noticeCodes(r, 't1@mac')).toEqual(['ask_offline', 'ask_queued'])
  expect(await lastQuestion(r, 0)).toMatchObject({ answer: 'B' })
  expect(r.commands('mac', 'answerQuestion')).toEqual([])
  await r.start('mac', [awaiting('t1')])
  await until(() => r.commands('mac', 'answerQuestion').length === 1)
  await settle(r)
  expect(r.commands('mac', 'answerQuestion')[0]?.args.picks).toEqual([{ option: 1 }])
  expect(await noticeCodes(r, 't1@mac')).toEqual(['ask_offline', 'ask_queued', 'answered_remotely'])
  expect(await rows(r)).toEqual([])
})

eachStore('a machine that returns with the question still open lets the buttons answer right away', async (env) => {
  const r = await started(env, awaiting('t1'))
  const { askId } = await posted(r, [single])
  await dropped(r)
  await until(async () => (await noticeCodes(r, 't1@mac')).includes('ask_offline'))
  await r.start('mac', [awaiting('t1')])
  await until(async () => (await rows(r))[0]?.state === 'open')
  expect(await pick(r, askId, 0, 0)).toEqual({ ok: true })
  expect(r.commands('mac', 'answerQuestion')).toHaveLength(1)
  expect(await noticeCodes(r, 't1@mac')).toEqual(['ask_offline', 'answered_remotely'])
})

eachStore('a question whose session ended while the machine slept is closed and a queued answer is not typed', async (env) => {
  const r = await started(env, awaiting('t1'))
  const { askId } = await posted(r, [single, multi])
  await dropped(r)
  await until(async () => (await noticeCodes(r, 't1@mac')).includes('ask_offline'))
  await pick(r, askId, 0, 0)
  await r.start('mac', [])
  await until(() => r.links.isOnline('mac'))
  await until(async () => (await noticeCodes(r, 't1@mac')).includes('session_ended'))
  await settle(r)
  expect(await noticeCodes(r, 't1@mac')).toEqual(['ask_offline', 'session_ended'])
  expect(r.commands('mac', 'answerQuestion')).toEqual([])
  expect((await messagesWith(r, 't1@mac', 'question')).flatMap((m) => m.actions)).toEqual([])
  expect(await rows(r)).toEqual([])
  expect(await toggle(r, askId, 1, 0)).toEqual({ ok: false, code: 'action_stale' })
})

const closedBy = async (env: StoreEnv, name: string, tool: string, others: string[] = []) => {
  const r = await started(env, awaiting('t1'))
  const { askId } = await posted(r, [single, multi])
  await pick(r, askId, 0, 1)
  await r.hook('mac', 't1', name, { tool_name: tool }, snap('t1', { sessionId: SID_A, status: 'busy', pane: PANE }))
  await settle(r)
  expect(await noticeCodes(r, 't1@mac')).toEqual(['answered_in_terminal', ...others])
  expect((await messagesWith(r, 't1@mac', 'question')).flatMap((m) => m.actions)).toEqual([])
  expect(await toggle(r, askId, 1, 0)).toEqual({ ok: false, code: 'action_stale' })
  expect(await submit(r, askId, 1)).toEqual({ ok: false, code: 'action_stale' })
  expect(r.commands('mac', 'answerQuestion')).toEqual([])
  expect(await rows(r)).toEqual([])
}

eachStore('PostToolUse of the question closes it without typing and later taps are stale', (env) => closedBy(env, 'PostToolUse', 'AskUserQuestion'))

eachStore('a user prompt closes the open questions', (env) => closedBy(env, 'UserPromptSubmit', 'Bash'))

eachStore('a stop closes the open questions', (env) => closedBy(env, 'Stop', 'Bash', ['done']))

eachStore('any other tool call closes the open questions', (env) => closedBy(env, 'PreToolUse', 'Bash'))

eachStore('a closing hook that arrives while the questions are still being posted closes them after the post', async (env) => {
  const r = await started(env, awaiting('t1'))
  const create = r.records.createMessage.bind(r.records)
  let release: () => void = noop
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  r.records.createMessage = async (input) => {
    if (input.blocks[0]?.type === 'question') await gate
    return create(input)
  }
  expect(await askHook(r, 't1', [single, multi])).toEqual({})
  await until(async () => (await rows(r)).length === 1)
  const closing = r.hook('mac', 't1', 'UserPromptSubmit', { prompt: 'go' }, snap('t1', { sessionId: SID_A, status: 'busy', pane: PANE }))
  await new Promise((resolve) => setTimeout(resolve, 30))
  release()
  await closing
  await settle(r)
  const messages = await messagesWith(r, 't1@mac', 'question')
  expect(messages).toHaveLength(2)
  expect(messages.flatMap((m) => m.actions)).toEqual([])
  expect(await noticeCodes(r, 't1@mac')).toEqual(['answered_in_terminal'])
  expect(await rows(r)).toEqual([])
})

eachStore('subagent hooks do not close a pending question', async (env) => {
  const r = await started(env, awaiting('t1'))
  await posted(r, [single])
  await r.hook('mac', 't1', 'PreToolUse', { tool_name: 'Read', agent_id: 'a1' }, awaiting('t1'))
  await r.hook('mac', 't1', 'PostToolUse', { tool_name: 'Read', agent_id: 'a1' }, awaiting('t1'))
  await r.hook('mac', 't1', 'Stop', { transcript_path: '/p/subagents/agent-1.jsonl' }, awaiting('t1'))
  await settle(r)
  expect(await rows(r)).toHaveLength(1)
  expect(await noticeCodes(r, 't1@mac')).toEqual([])
  await r.hook('mac', 't1', 'PostToolUse', { tool_name: 'AskUserQuestion' }, snap('t1', { sessionId: SID_A, status: 'busy', pane: PANE }))
  await settle(r)
  expect(await rows(r)).toEqual([])
})

eachStore('a new question replaces the open one', async (env) => {
  const r = await started(env, awaiting('t1'))
  const first = await posted(r, [single, multi])
  expect(await askHook(r, 't1', [second])).toEqual({})
  await settle(r)
  expect(await noticeCodes(r, 't1@mac')).toEqual(['answered_in_terminal'])
  expect(await pick(r, first.askId, 0, 0)).toEqual({ ok: false, code: 'action_stale' })
  expect(await rows(r)).toHaveLength(1)
  const latest = (await questionBlocks(r, 't1@mac')).at(-1)
  expect(latest?.question).toBe('Name?')
})

eachStore('invalid tool input answers at once and posts nothing', async (env) => {
  const r = await started(env, awaiting('t1'))
  const reply = await r.hook('mac', 't1', 'PreToolUse', { tool_name: 'AskUserQuestion', tool_input: {} }, awaiting('t1'))
  await settle(r)
  expect(reply).toEqual({})
  expect(await r.all('t1@mac')).toEqual([])
})

eachStore('a question never expires: buttons still answer after a long wait', async (env) => {
  const r = await started(env, awaiting('t1'))
  const { askId } = await posted(r, [single])
  env.clock.advance(24 * 3_600_000)
  expect(await pick(r, askId, 0, 1)).toEqual({ ok: true })
  expect(r.commands('mac', 'answerQuestion')[0]?.args.picks).toEqual([{ option: 1 }])
})

eachStore('a session that ends closes the question and late taps are stale', async (env) => {
  const r = await started(env, awaiting('t1'))
  const { askId } = await posted(r, [single])
  r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: snap('t1', { sessionId: SID_A, status: 'ended', connected: false }) } })
  await until(async () => (await noticeCodes(r, 't1@mac')).includes('session_ended'))
  expect((await messagesWith(r, 't1@mac', 'question'))[0]?.actions).toEqual([])
  expect(await pick(r, askId, 0, 0)).toEqual({ ok: false, code: 'action_stale' })
  expect(r.commands('mac', 'answerQuestion')).toEqual([])
})

eachStore('two machines with the same tag answer only their own terminal', async (env) => {
  const r = await interactRig(env, {
    machines: [
      { id: 'mac', name: 'MacBook' },
      { id: 'srv', name: 'Server' },
    ],
  })
  await r.start('mac', [awaiting('t1', SID_A)])
  await r.start('srv', [awaiting('t1', SID_B)])
  await askHook(r, 't1', [single], { machine: 'mac', session: awaiting('t1', SID_A) })
  await askHook(r, 't1', [single], { machine: 'srv', session: awaiting('t1', SID_B) })
  await settle(r)
  const server = await firstAskId(r, 't1@srv')
  expect(server).not.toBe(await firstAskId(r, 't1@mac'))
  expect(await pick(r, server, 0, 1)).toEqual({ ok: true })
  expect(r.commands('srv', 'answerQuestion')).toHaveLength(1)
  expect(r.commands('mac', 'answerQuestion')).toEqual([])
  expect(await noticeCodes(r, 't1@mac')).toEqual([])
  expect(await rows(r)).toHaveLength(1)
})

const userDelivery = async (r: Awaited<ReturnType<typeof started>>) => (await r.all('t1@mac')).filter((m) => m.author.kind === 'user').map((m) => m.delivery)

eachStore('typed text that answers a question turns read only once the answer command is acknowledged as sent', async (env) => {
  const r = await started(env, awaiting('t1'))
  const { askId } = await posted(r, [single, second])
  await pick(r, askId, 0, 0)
  await r.send('t1@mac', 'Scherff')
  expect(await userDelivery(r)).toEqual(['read'])
})

eachStore('typed text answering a question stays stored when the answer is not typed as sent', async (env) => {
  const r = await started(env, awaiting('t1'), { answerQuestion: () => ({ result: 'stuck' }) })
  await posted(r, [single])
  await r.send('t1@mac', 'x')
  expect(await userDelivery(r)).toEqual(['stored'])
})
