import { FILE_OFFER_MAX_BYTES } from '@scherff/protocol'
import { z } from 'zod'
import type { ToolResult } from './bridge-mcp'
import type { FileResult } from './results'

export const sendFileTool = {
  name: 'send_file',
  annotations: { title: 'Send file to user', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  description: `Send an image or file from this machine to the user (up to ${String(FILE_OFFER_MAX_BYTES / (1024 * 1024))} MB).`,
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Absolute path of the file to send' },
      caption: { type: 'string', description: 'Optional short caption' },
    },
    required: ['path'],
  },
}

const sendFileArgs = z.object({ path: z.string().min(1), caption: z.string().optional() })

export async function callSendFileTool(run: (path: string, caption?: string) => Promise<FileResult>, args: unknown): Promise<ToolResult> {
  const a = sendFileArgs.safeParse(args ?? {})
  if (!a.success) return { content: [{ type: 'text', text: 'path is required' }], isError: true }
  const r = await run(a.data.path, a.data.caption)
  if (r.ok) return { content: [{ type: 'text', text: 'sent' }] }
  return { content: [{ type: 'text', text: `not sent: ${r.error ?? 'internal'}` }], isError: true }
}
