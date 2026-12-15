import { z } from 'zod'
import { branchNameSchema, objectIdSchema, wipRefSchema } from './ids'

export const localWorkSchema = z.object({
  dirty: z.number().int().nonnegative(),
  unpushed: z.boolean(),
  untracked: z.number().int().nonnegative(),
  branch: branchNameSchema.optional(),
  head: objectIdSchema.optional(),
  tree: objectIdSchema.optional(),
})

export type LocalWork = z.infer<typeof localWorkSchema>

export const syncPrepareReplySchema = z.object({
  work: localWorkSchema,
  snapshot: z.object({ sha: objectIdSchema, ref: wipRefSchema }).optional(),
})

export type SyncPrepareReply = z.infer<typeof syncPrepareReplySchema>

export const gitTargetSchema = z.object({
  branch: z.string().optional(),
  sha: z.string().optional(),
  wip: z.boolean().optional(),
  remoteUrl: z.string().optional(),
})

export type GitTarget = z.infer<typeof gitTargetSchema>

export const handoffStateSchema = z.discriminatedUnion('repo', [
  z.object({ repo: z.literal(false) }),
  z.object({
    repo: z.literal(true),
    clean: z.boolean(),
    changes: z.number().int().nonnegative(),
    untracked: z.array(z.string()).max(20),
    untrackedCount: z.number().int().nonnegative(),
    branch: z.string().optional(),
    head: z.string().optional(),
    remoteUrl: z.string().optional(),
    pushed: z.boolean(),
    wipSha: z.string().optional(),
    wipRef: z.string().optional(),
  }),
])

export type HandoffState = z.infer<typeof handoffStateSchema>

export const checkoutReceiptSchema = z.object({ branch: z.string().optional(), sha: z.string(), detached: z.boolean() })

export const handoffReceiptSchema = z.object({
  received: z.number().int().optional(),
  dropped: z.number().int().nonnegative().optional(),
  backup: z.string().optional(),
  git: checkoutReceiptSchema.optional(),
})

export type HandoffReceipt = z.infer<typeof handoffReceiptSchema>

export function wipNeeded(state: Extract<HandoffState, { repo: true }>, includeUntracked: boolean): boolean {
  return !state.pushed || state.changes > 0 || (includeUntracked && state.untrackedCount > 0)
}
