import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  agentConfigSchema,
  createAgent,
  HOOK_TOKEN_HEADER,
  hookToken,
  localEndpoint,
  type Agent,
  type AgentConfig,
  type AgentPlugin,
  type AgentRuntime,
} from '../../src/index'
import type { HubDouble } from './hub-double'
import { execOf } from './exec'
import { openBridge } from './local'
import { shortDir, tempDir } from './sessions'

export const agentExec = execOf((cmd) => {
  if (cmd[0] === 'tmux') return { code: 1, out: '' }
  if (cmd[1] === 'auth') return { code: 0, out: JSON.stringify({ loggedIn: true, email: 'me@example.com' }) }
  return { code: 0, out: '' }
})

export function testConfig(hub: HubDouble, over: Record<string, unknown> = {}): AgentConfig {
  return agentConfigSchema.parse({
    hubUrl: hub.url,
    machineId: 'laptop',
    token: 'secret',
    name: 'Laptop',
    favorites: [{ label: 'demo', path: '/x/demo' }],
    ...over,
  })
}

export interface RunningAgent {
  agent: Agent
  home: string
  projectsDir: string
  stop(): Promise<void>
}

export interface RunOptions {
  config?: Record<string, unknown>
  runtime?: AgentRuntime
  rawConfig?: boolean
  home?: string
  plugins?: AgentPlugin[]
}

export async function runAgent(hub: HubDouble, options: RunOptions = {}): Promise<RunningAgent> {
  const home = options.home ?? shortDir()
  const projectsDir = join(tempDir(), 'projects')
  const config = testConfig(hub, options.config)
  if (options.rawConfig === true) writeFileSync(join(home, 'agent.json'), JSON.stringify(config), { mode: 0o600 })
  const agent = createAgent({
    config,
    home,
    plugins: options.plugins ?? [],
    runtime: { exec: agentExec, projectsDir, userHome: tempDir(), processPath: '', ...options.runtime },
  })
  await agent.start()
  return { agent, home, projectsDir, stop: () => agent.stop() }
}

export async function bridge(home: string, tag: string, extra: object = {}) {
  return openBridge(localEndpoint(home), tag, 7, extra)
}

export const hookBody = (tag: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  tag,
  pid: 7,
  hook_event_name: 'UserPromptSubmit',
  session_id: 'sid-a',
  cwd: '/x/demo',
  ...over,
})

export const postHook = async (home: string, body: Record<string, unknown>): Promise<unknown> => {
  const res = await fetch('http://localhost/hook', {
    method: 'POST',
    body: JSON.stringify(body),
    unix: localEndpoint(home).socketPath,
    headers: { [HOOK_TOKEN_HEADER]: hookToken(home) },
  })
  return res.json()
}

export async function getSessions(home: string): Promise<{ tag: string; title: string; status: string; connected: boolean }[]> {
  const res = await fetch('http://localhost/sessions', { unix: localEndpoint(home).socketPath })
  return (await res.json()) as { tag: string; title: string; status: string; connected: boolean }[]
}

export function transcriptFile(projectsDir: string, sessionId: string, name = 'proj'): string {
  const dir = join(projectsDir, name)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `${sessionId}.jsonl`)
  writeFileSync(path, '')
  return path
}

export const assistantLine = (text: string, extra: object = {}): string =>
  `${JSON.stringify({ type: 'assistant', uuid: `u-${text}`, message: { role: 'assistant', content: [{ type: 'text', text }] }, ...extra })}\n`

export function append(path: string, line: string): void {
  appendFileSync(path, line)
}
