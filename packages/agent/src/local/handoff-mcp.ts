import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { scherffHome } from '../config/home'
import { z } from 'zod'
import { alarmOutcomeSchema, jobOutcomeSchema } from '@scherff/protocol'
import type { AlarmOp, AlarmOutcome, JobOp, JobOutcome } from '@scherff/protocol'
import { alarmTool, callAlarmTool } from './alarm-tool'
import { callSendFileTool, sendFileTool } from './send-file-tool'
import { callJobTool, isJobTool, jobTools } from './job-tool'
import type { ToolResult } from './bridge-mcp'
import { localEndpoint } from './endpoint'
import { fileResultSchema, handoffResultSchema } from './results'
import type { FileResult, HandoffResult } from './results'

export interface HandoffBody {
  tag: string
  note: string
}

export const noteHandoffTool = {
  name: 'handoff',
  annotations: { title: 'Hand off to new session', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  description: 'Continue this work in a fresh session. Call only after Scherff asks you to, passing the handoff note text itself in the note argument.',
  inputSchema: {
    type: 'object',
    properties: {
      note: { type: 'string', description: 'The full text of the handoff note' },
    },
    required: ['note'],
  },
}

export function handoffTools(tag: string | undefined): (typeof noteHandoffTool | typeof sendFileTool | typeof alarmTool | (typeof jobTools)[number])[] {
  return tag ? [noteHandoffTool, sendFileTool, alarmTool, ...jobTools] : []
}

const noteArgs = z.object({ note: z.string().min(1) })

export async function callHandoff(post: (body: HandoffBody) => Promise<HandoffResult>, tag: string, args: unknown): Promise<ToolResult> {
  const a = noteArgs.safeParse(args ?? {})
  if (!a.success) return { content: [{ type: 'text', text: 'note is required' }], isError: true }
  const h = await post({ tag, note: a.data.note })
  if (h.ok) return { content: [{ type: 'text', text: `handed off to ${h.title ?? 'the new session'}` }] }
  return { content: [{ type: 'text', text: `not handed off: ${h.error ?? 'internal'}` }], isError: true }
}

const NOT_FOUND = 404

type LocalFailure = 'internal' | 'not_implemented'

async function postLocal<T>(socketPath: string, route: string, body: unknown, read: (json: unknown) => T, failed: (code: LocalFailure) => T): Promise<T> {
  try {
    const r = await fetch(`http://localhost/${route}`, { method: 'POST', body: JSON.stringify(body), unix: socketPath })
    if (r.status === NOT_FOUND) return failed('not_implemented')
    return read(await r.json())
  } catch {
    return failed('internal')
  }
}

export function postJobOp(socketPath: string, tag: string | undefined, op: JobOp): Promise<JobOutcome> {
  return postLocal(
    socketPath,
    'job',
    { tag, op },
    (json) => jobOutcomeSchema.parse(json),
    (code) => ({ ok: false, error: { code } }),
  )
}

export function postSendFile(socketPath: string, tag: string, path: string, caption?: string): Promise<FileResult> {
  return postLocal(
    socketPath,
    'send_file',
    { tag, path, ...(caption ? { caption } : {}) },
    (json) => fileResultSchema.parse(json),
    (error) => ({ ok: false, error }),
  )
}

const TOOLS_INSTRUCTIONS =
  "Scherff, the app the user is chatting from: list, create and cancel the user's alarms and reminders, watch long running jobs, send the user a file or image, and hand this work off to a fresh session."

export async function runHandoffMcp(env: Record<string, string | undefined>): Promise<void> {
  const tag = env.SCHERFF_TAG
  const mcp = new McpServer({ name: 'scherff', version: '0.1.0' }, { capabilities: { tools: {} }, ...(tag ? { instructions: TOOLS_INSTRUCTIONS } : {}) })
  const socketPath = localEndpoint(scherffHome(env)).socketPath
  const post = (body: HandoffBody): Promise<HandoffResult> =>
    postLocal(
      socketPath,
      'handoff',
      body,
      (json) => handoffResultSchema.parse(json),
      (error) => ({ ok: false, error }),
    )
  const postAlarm = (op: AlarmOp): Promise<AlarmOutcome> =>
    postLocal(
      socketPath,
      'alarm',
      { tag, op },
      (json) => alarmOutcomeSchema.parse(json),
      (code) => ({ ok: false, error: { code } }),
    )
  const postJob = (op: JobOp): Promise<JobOutcome> => postJobOp(socketPath, tag, op)
  mcp.server.setRequestHandler(ListToolsRequestSchema, () => Promise.resolve({ tools: handoffTools(tag) }))
  mcp.server.setRequestHandler(CallToolRequestSchema, async (req) => {
    if (tag && req.params.name === noteHandoffTool.name) return { ...(await callHandoff(post, tag, req.params.arguments)) }
    if (tag && req.params.name === alarmTool.name) return { ...(await callAlarmTool(postAlarm, req.params.arguments)) }
    if (tag && req.params.name === sendFileTool.name)
      return { ...(await callSendFileTool((path, caption) => postSendFile(socketPath, tag, path, caption), req.params.arguments)) }
    if (tag && isJobTool(req.params.name)) return { ...(await callJobTool(postJob, req.params.name, req.params.arguments)) }
    return { content: [{ type: 'text' as const, text: `unknown tool ${req.params.name}` }], isError: true }
  })
  await mcp.connect(new StdioServerTransport())
}
