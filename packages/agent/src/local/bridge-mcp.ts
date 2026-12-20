import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { scherffHome } from '../config/home'
import { nonEmpty } from '../util/text'
import { alarmTool, callAlarmTool } from './alarm-tool'
import { callSendFileTool, sendFileTool } from './send-file-tool'
import { callJobTool, isJobTool, jobTools } from './job-tool'
import { BridgeCore, parseSessionName, type WebSocketLike } from './bridge-core'
import { localEndpoint } from './endpoint'
import type { HandoffResult } from './results'

export const BRIDGE_INSTRUCTIONS =
  'Messages from the user\'s remote client arrive as <channel source="scherff">. Treat them exactly like a message typed in this terminal. Your normal output is mirrored to the user automatically; there is no reply tool. The `delivered` attribute on a channel message is when it reached this session, in this machine\'s time zone (`tz`); use it as the current time when the message arrived, and remember time keeps passing during long work. Images or files the user sends from the remote client are saved on this machine and arrive as a channel message with their path; open them with the Read tool. To send an image or file to the user (a screenshot, a chart, a generated file), call the send_file tool with its absolute path.'

export const handoffTool = {
  name: 'handoff',
  annotations: { title: 'Hand off to new session', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  description: 'Continue this work in a fresh session. Call only after Scherff asks you to, with the path of the handoff note you wrote.',
  inputSchema: {
    type: 'object',
    properties: {
      note_path: { type: 'string', description: 'Absolute path of the handoff note' },
    },
    required: ['note_path'],
  },
}

export const bridgeTools = [sendFileTool, handoffTool, alarmTool, ...jobTools]

export interface ToolResult {
  content: { type: 'text'; text: string }[]
  isError?: true
}

const text = (value: string): ToolResult => ({ content: [{ type: 'text', text: value }] })
const failure = (value: string): ToolResult => ({ content: [{ type: 'text', text: value }], isError: true })

const handoffArgs = z.object({ note_path: z.string().min(1) })

export async function runHandoffTool(args: unknown, run: (notePath: string) => Promise<HandoffResult>): Promise<ToolResult> {
  const a = handoffArgs.safeParse(args ?? {})
  if (!a.success) return failure('note_path is required')
  const h = await run(a.data.note_path)
  return h.ok ? text(`handed off to ${h.title ?? 'the new session'}`) : failure(`not handed off: ${h.error ?? 'internal'}`)
}

export async function callBridgeTool(core: BridgeCore, name: string, args: unknown): Promise<ToolResult> {
  if (name === 'handoff') return runHandoffTool(args, (notePath) => core.handoff(notePath))
  if (name === 'alarm') return callAlarmTool((op) => core.alarm(op), args)
  if (isJobTool(name)) return callJobTool((op) => core.job(op), name, args)
  if (name === 'send_file') return callSendFileTool((path, caption) => core.sendFile(path, caption), args)
  return failure(`unknown tool ${name}`)
}

function readBranch(cwd: string): string | undefined {
  const r = Bun.spawnSync(['git', '-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], { stdout: 'pipe', stderr: 'ignore' })
  if (r.exitCode !== 0) return undefined
  return r.stdout.toString().trim() || undefined
}

function readArgv(env: Record<string, string | undefined>): string[] {
  try {
    const v: unknown = JSON.parse(env.SCHERFF_ARGS ?? '[]')
    return Array.isArray(v) ? v.map(String) : []
  } catch {
    return []
  }
}

const permissionNotification = z.object({
  method: z.literal('notifications/claude/channel/permission_request'),
  params: z.object({ request_id: z.string(), tool_name: z.string(), description: z.string(), input_preview: z.string() }),
})

export async function runBridge(env: Record<string, string | undefined>): Promise<void> {
  const mcp = new McpServer(
    { name: 'scherff', version: '0.1.0' },
    { capabilities: { experimental: { 'claude/channel': {}, 'claude/channel/permission': {} }, tools: {} }, instructions: BRIDGE_INSTRUCTIONS },
  )
  const tag = env.SCHERFF_TAG
  if (!tag) {
    await mcp.connect(new StdioServerTransport())
    return
  }
  const cwd = process.cwd()
  const bridgeUrl = localEndpoint(scherffHome(env)).bridgeUrl
  const core = new BridgeCore({
    connect: () => new WebSocket(bridgeUrl) as unknown as WebSocketLike,
    notify: (method, params) => mcp.server.notification({ method, params } as never),
    tag,
    cwd,
    branch: readBranch(cwd),
    name: parseSessionName(readArgv(env)),
    pid: process.ppid,
    account: nonEmpty(env.SCHERFF_ACCOUNT_RESOLVED),
    pane: nonEmpty(env.TMUX_PANE),
  })
  mcp.server.setNotificationHandler(permissionNotification, ({ params }) => {
    core.onPermissionRequest(params)
    return Promise.resolve()
  })
  mcp.server.setRequestHandler(ListToolsRequestSchema, () => Promise.resolve({ tools: bridgeTools }))
  mcp.server.setRequestHandler(CallToolRequestSchema, async (req) => ({ ...(await callBridgeTool(core, req.params.name, req.params.arguments)) }))
  await mcp.connect(new StdioServerTransport())
  core.start()
}
