import { z } from 'zod'
import { alarmOpSchema, alarmOutcomeSchema } from './alarms'
import { jobOpSchema, jobOutcomeSchema } from './jobs'
import { permissionRequestSchema, hookEventSchema } from './events'
import { noticeSchema } from './errors'
import { SYNC_NAME_MAX } from './limits'

export const bridgeToAgentSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    tag: z.string().min(1),
    cwd: z.string(),
    name: z.string().optional(),
    branch: z.string().optional(),
    pid: z.number().int().optional(),
    account: z.string().optional(),
    pane: z.string().optional(),
  }),
  permissionRequestSchema,
  z.object({ type: z.literal('send_file'), id: z.string(), path: z.string(), caption: z.string().optional() }),
  z.object({ type: z.literal('handoff'), id: z.string(), notePath: z.string() }),
  z.object({ type: z.literal('alarm'), id: z.string(), op: alarmOpSchema }),
  z.object({ type: z.literal('job'), id: z.string(), op: jobOpSchema }),
])

export const agentToBridgeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('inbound'), text: z.string() }),
  z.object({ type: z.literal('verdict'), request_id: z.string(), behavior: z.enum(['allow', 'deny']) }),
  z.object({ type: z.literal('send_file_result'), id: z.string(), ok: z.boolean(), error: z.string().optional() }),
  z.object({ type: z.literal('handoff_result'), id: z.string(), ok: z.boolean(), title: z.string().optional(), error: z.string().optional() }),
  z.object({ type: z.literal('alarm_result'), id: z.string(), outcome: alarmOutcomeSchema }),
  z.object({ type: z.literal('job_result'), id: z.string(), outcome: jobOutcomeSchema }),
])

export const hookRequestSchema = hookEventSchema

export const syncApiRequestSchema = z.object({
  cwd: z.string().min(1),
  choice: z.enum(['local', 'remote']).optional(),
  token: z.string().max(100).optional(),
  cancel: z.literal(true).optional(),
})

export const syncApiReplySchema = z.object({
  notices: z.array(noticeSchema).max(8).optional(),
  choice: z.object({ name: z.string().max(SYNC_NAME_MAX), token: z.string().max(100) }).optional(),
})

export type BridgeToAgent = z.infer<typeof bridgeToAgentSchema>
export type AgentToBridge = z.infer<typeof agentToBridgeSchema>
export type SyncApiRequest = z.infer<typeof syncApiRequestSchema>
export type SyncApiReply = z.infer<typeof syncApiReplySchema>
