import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import type { AgentPlugin, HubPluginContext, PluginHandle } from '../src/index'
import { createPlugin } from './fixtures/sample-plugin'

const fixture = join(import.meta.dir, 'fixtures', 'sample-plugin.ts')

function importsOf(file: string): string[] {
  return [...readFileSync(file, 'utf8').matchAll(/from '([^']+)'/g)].map((m) => m[1] ?? '')
}

describe('plugin contracts in the sdk', () => {
  test('the sample plugin imports only the sdk', () => {
    expect(importsOf(fixture).sort()).toEqual(['@scherff/sdk'])
  })

  test('the protocol agent plugin types are re-exported', () => {
    const plugin: AgentPlugin = { name: 'sample', start: () => undefined, stop: () => undefined }
    expect(plugin.name).toBe('sample')
  })

  test('a plugin built on the handle starts against a stub and registers its parts', async () => {
    const calls: string[] = []
    const handle = {
      conversations: {
        open: (input: { title: string }) => {
          calls.push(`open:${input.title}`)
          return Promise.resolve({ id: '01HZX3J6V9Q2W8E4R5T7Y0ABCD' })
        },
      },
      actions: (handlers: Record<string, unknown>) => calls.push(`actions:${Object.keys(handlers).join(',')}`),
      hooks: (hooks: Record<string, unknown>) => calls.push(`hooks:${Object.keys(hooks).sort().join(',')}`),
      onAgent: (kind: string) => calls.push(`onAgent:${kind}`),
      dashboardButtons: (buttons: unknown[]) => calls.push(`buttons:${String(buttons.length)}`),
      startSession: () => Promise.resolve({ ok: true, conversationId: '01HZX3J6V9Q2W8E4R5T7Y0ABCE' }),
      files: { put: () => Promise.resolve({ ok: false, code: 'not_supported' }) },
      clock: { now: () => 7, setTimeout: () => 0 },
    } as unknown as PluginHandle
    const ctx = { plugin: handle, send: () => Promise.resolve({ ok: true }) } as unknown as HubPluginContext
    const plugin = createPlugin({ title: 'T' })
    await plugin.start(ctx)
    expect(plugin.id).toBe('sample')
    expect(calls).toEqual(['open:T', 'actions:close', 'hooks:claimControlText,onUserFile,onUserMessage', 'onAgent:ping', 'buttons:1'])
    await plugin.stop()
  })
})
