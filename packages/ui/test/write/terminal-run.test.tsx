import { afterEach, beforeEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { en, setUiLocale, tr } from '@scherff/client'
import type { Message } from '@scherff/sdk/browser'
import { installDom } from '../dom'
import { liveEntry } from '../list/support'
import { chatRig } from '../chat/support'
import { bootPayload } from '../support'
import { click, CONV, flush, input, intentsOf, key, message, tool, type, ulid } from './support'

const dashboard = { ...bootPayload().dashboard, sessions: [liveEntry(CONV)] }
const withoutTerminal = () => {
  const entry = liveEntry(CONV)
  return { ...bootPayload().dashboard, sessions: [{ ...entry, capabilities: { ...entry.capabilities, terminal: false } }] }
}

const confirms: string[] = []
const answer = { value: true }

beforeEach(() => {
  installDom()
  confirms.length = 0
  answer.value = true
  window.confirm = (text?: string) => {
    confirms.push(String(text))
    return answer.value
  }
})

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const performed = (rig: ReturnType<typeof chatRig>) => intentsOf(rig).filter((body) => body.type === 'perform')
const sent = (rig: ReturnType<typeof chatRig>) => intentsOf(rig).filter((body) => body.type === 'userMessage')
const runAction = (line: string) => ({ type: 'perform', action: { type: 'session.terminal', conversationId: ulid(CONV), run: line } })

function code(text: string, lang = 'bash'): Message[] {
  return [message(1, ulid(CONV), { blocks: [{ type: 'markdown', text: `\`\`\`${lang}\n${text}\n\`\`\`` }] })]
}

test('typing a bang command and sending asks first and then runs it in the terminal instead of messaging the assistant', async () => {
  const rig = chatRig({ dashboard })
  await rig.open(CONV)
  type(rig, '!ls -la')
  key(rig, 'Enter')
  await flush()
  expect(confirms.length).toBe(1)
  expect(confirms[0]).toContain('!ls -la')
  expect(performed(rig)).toEqual([runAction('!ls -la')])
  expect(sent(rig)).toEqual([])
  expect(input(rig).value).toBe('')
})

test('declining the confirmation runs nothing, sends no message and gives the text back to the input', async () => {
  answer.value = false
  const rig = chatRig({ dashboard })
  await rig.open(CONV)
  type(rig, '!ls')
  key(rig, 'Enter')
  await flush()
  expect(performed(rig)).toEqual([])
  expect(sent(rig)).toEqual([])
  expect(input(rig).value).toBe('!ls')
})

test('declining the confirmation keeps the reply target', async () => {
  answer.value = false
  const rig = chatRig({ dashboard, history: { 1: [message(1, ulid(CONV), { blocks: [{ type: 'markdown', text: 'original words' }] })] } })
  await rig.open(CONV)
  await tool(rig, ulid(1), 'tool-reply')
  type(rig, '!ls')
  key(rig, 'Enter')
  await flush()
  expect(input(rig).value).toBe('!ls')
  expect(rig.view.getByTestId('ctx').textContent).toContain('original words')
})

test('a bang message in a session without a terminal is an ordinary message', async () => {
  const rig = chatRig({ dashboard: withoutTerminal() })
  await rig.open(CONV)
  type(rig, '!ls')
  key(rig, 'Enter')
  await flush()
  expect(confirms).toEqual([])
  expect(sent(rig)).toMatchObject([{ text: '!ls' }])
})

test('a refused run shows the notice as a toast', async () => {
  const rig = chatRig({ dashboard })
  await rig.open(CONV)
  rig.result.value = { ok: false, code: 'terminal_busy' }
  type(rig, '!ls')
  key(rig, 'Enter')
  await flush()
  expect(rig.toasts.length).toBe(1)
})

test('a bang text that is not one safe line is kept in the box with the one line notice instead of reaching the assistant', async () => {
  const rig = chatRig({ dashboard })
  await rig.open(CONV)
  for (const text of ['!a\nb', '!', `!ls${' '.repeat(9)}; x`]) {
    rig.toasts.length = 0
    type(rig, text)
    key(rig, 'Enter')
    await flush()
    expect(rig.toasts).toEqual(['Send a single line'])
    expect(input(rig).value).toBe(text)
  }
  expect(sent(rig)).toEqual([])
  expect(performed(rig)).toEqual([])
  expect(confirms).toEqual([])
})

test('a single line shell code block has a run button that asks and runs the same line', async () => {
  const rig = chatRig({ dashboard, history: { 1: code('npm test') } })
  await rig.open(CONV)
  const button = rig.view.getByTestId('code-run')
  expect(button.getAttribute('aria-label')).toBe(en['terminal.run'])
  click(button)
  await flush()
  expect(confirms[0]).toContain('!npm test')
  expect(performed(rig)).toEqual([runAction('!npm test')])
})

test('the run button label follows the locale', async () => {
  const rig = chatRig({ dashboard, locale: 'tr', history: { 1: code('npm test') } })
  await rig.open(CONV)
  expect(rig.view.getByTestId('code-run').getAttribute('aria-label')).toBe(tr['terminal.run'])
})

test('code that is not a single shell line has no run button', async () => {
  const other = chatRig({ dashboard, history: { 1: code('const a = 1', 'ts') } })
  await other.open(CONV)
  expect(other.view.queryByTestId('code-run')).toBeNull()
  cleanup()
  const multi = chatRig({ dashboard, history: { 1: code('cd a\nls') } })
  await multi.open(CONV)
  expect(multi.view.queryByTestId('code-run')).toBeNull()
})

test('a session without a terminal shows no run button', async () => {
  const rig = chatRig({ dashboard: withoutTerminal(), history: { 1: code('ls') } })
  await rig.open(CONV)
  expect(rig.view.queryByTestId('code-run')).toBeNull()
})
