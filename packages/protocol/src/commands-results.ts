import { z } from 'zod'
import type { CommandName } from './commands'
import { checkoutReceiptSchema, handoffReceiptSchema, handoffStateSchema, localWorkSchema, syncPrepareReplySchema } from './git'
import { toolkitImportedSchema } from './toolkit'
import { toolkitPluginApplyResultSchema, toolkitPluginReadResultSchema } from './toolkit-plugins'
import { machineFavoriteSchema, pastSessionSchema, subagentSnapshotSchema, termViewSchema } from './session'

const noPane = z.object({ noPane: z.literal(true) })

export const commandResultSchemas = {
  inbound: z.undefined(),
  verdict: z.undefined(),
  launch: z.object({ tag: z.string().min(1) }),
  resume: z.undefined(),
  setModel: z.undefined(),
  stop: z.undefined(),
  stopIfDetached: z.object({ stopped: z.boolean() }),
  isDetached: z.object({ detached: z.boolean() }),
  subagents: subagentSnapshotSchema.optional(),
  close: z.object({ closed: z.boolean() }),
  rolloverStart: z.undefined(),
  switchAccount: z.object({ outcome: z.enum(['switched', 'not_hosted', 'busy']) }),
  loginStart: z.object({ started: z.boolean(), key: z.string().optional() }),
  loginCode: z.undefined(),
  loginCancel: z.object({ cancelled: z.boolean() }),
  providerLogin: z.undefined(),
  providerLoginCode: z.undefined(),
  accountRemove: z.object({ result: z.enum(['removed', 'logout_failed', 'missing']) }),
  handoffPrepare: handoffStateSchema,
  handoffReceive: handoffReceiptSchema,
  transcriptResend: z.object({ offset: z.number().int().nonnegative() }),
  isHosted: z.object({ hosted: z.boolean() }),
  pastSessions: z.object({ sessions: z.array(pastSessionSchema) }),
  answerQuestion: z.object({ result: z.enum(['sent', 'typing', 'closed', 'stuck', 'missing', 'moved', 'no-pane']) }),
  syncPrepare: syncPrepareReplySchema,
  syncApply: z.object({ git: checkoutReceiptSchema, backup: z.string().optional() }),
  localWork: localWorkSchema,
  repoAdd: z.object({ favorite: machineFavoriteSchema }),
  providerInstall: z.undefined(),
  acpAdd: z.object({ provider: z.string().min(1) }),
  acpMode: z.undefined(),
  acpRemove: z.undefined(),
  terminal: z.union([z.object({ ok: z.boolean(), screen: z.string().optional() }), noPane]),
  filePut: z.object({ path: z.string().optional() }),
  fileGet: z.object({ data: z.string() }),
  fileDone: z.object({}),
  termOpen: z.union([termViewSchema, noPane]),
  termInput: z.object({ ok: z.boolean() }).optional(),
  termClose: z.undefined(),
  memoryMoveLink: z.object({ backup: z.string() }),
  memoryWiden: z.object({ added: z.array(z.string()) }),
  memoryHandover: z.undefined(),
  toolkitImport: toolkitImportedSchema,
  toolkitReplace: z.object({ backup: z.string() }),
  toolkitForget: z.undefined(),
  pluginRead: toolkitPluginReadResultSchema,
  pluginApply: toolkitPluginApplyResultSchema,
} as const satisfies Record<CommandName, z.ZodType>

export type CommandResult<N extends CommandName> = z.infer<(typeof commandResultSchemas)[N]>
