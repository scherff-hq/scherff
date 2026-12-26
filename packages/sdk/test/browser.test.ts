import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { ID, ID2 } from './support'
import { coreEventSchema } from '../src/events'
import * as browser from '../src/browser'

test('conversation.read is a core event with the conversation and the message', () => {
  const event = { type: 'conversation.read' as const, seq: 1, at: 2, conversationId: ID, messageId: ID2 }
  expect(coreEventSchema.parse(event)).toEqual(event)
  expect(coreEventSchema.safeParse({ ...event, messageId: 'x' }).success).toBe(false)
})

test('the browser entry exposes only catalogs, formatters, the provider label and file helpers and model types', () => {
  expect(Object.keys(browser).sort()).toEqual(
    [
      'ALARM_LIMIT_KEYS',
      'ALARM_LIST_MAX',
      'ALARM_RUNS_FOREVER',
      'CHAT_PLUGIN',
      'NOTICE_CODES',
      'SEND_FILES_MAX',
      'contextLine',
      'en',
      'formatContext',
      'formatCost',
      'formatDuration',
      'formatReset',
      'formatUsage',
      'playableMedia',
      'providerLabelOf',
      'resetTime',
      'tr',
      't',
    ].sort(),
  )
  expect(browser.t('en', 'done')).toBe(browser.en.done)
})

test('the browser entry bundles for the browser without a node or bun import', async () => {
  const result = await Bun.build({ entrypoints: [join(import.meta.dir, '../src/browser.ts')], target: 'browser', minify: false })
  expect(result.success).toBe(true)
  const code = (await Promise.all(result.outputs.map((o) => o.text()))).join('\n')
  expect(code).not.toMatch(/["']node:/)
  expect(code).not.toMatch(/["']bun["']/)
  expect(code).not.toContain('zod')
})
