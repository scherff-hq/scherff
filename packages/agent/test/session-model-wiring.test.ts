import { afterEach, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildParts } from '../src/agent/parts'
import { testConfig, agentExec } from './support/agent-run'
import { cleanupDirs, shortDir, tempDir } from './support/sessions'

afterEach(cleanupDirs)

test('the session list takes the context limit of a connection model from the model monitor', () => {
  const home = shortDir()
  const accounts = [{ id: 'aaaa0001', label: 'Cloud', api: { kind: 'gemini', hub: { base: 'https://hub.example/agent/model' } } }]
  const config = testConfig({ url: 'ws://127.0.0.1:1' } as Parameters<typeof testConfig>[0], { accounts })
  writeFileSync(join(home, 'agent.json'), JSON.stringify(config), { mode: 0o600 })
  const parts = buildParts({ config, home, plugins: [], runtime: { exec: agentExec, userHome: tempDir(), projectsDir: tempDir(), processPath: '' } }, () => {
    throw new Error('no core here')
  })
  parts.models.seed('aaaa0001', [{ id: 'big', label: 'Big', context: 196_608 }])
  const path = join(tempDir(), 't.jsonl')
  writeFileSync(path, JSON.stringify({ type: 'assistant', message: { model: 'big', usage: { input_tokens: 5 } } }) + '\n')
  parts.table.onBridgeHello({ tag: 't1', cwd: '/x', account: 'aaaa0001' })
  parts.table.applyHook({ tag: 't1', hook_event_name: 'Stop', session_id: 's', cwd: '/x', transcript_path: path })
  expect(parts.table.get('t1')).toMatchObject({ contextUsed: 5, contextLimit: 196_608 })
  parts.jobs.close()
})
