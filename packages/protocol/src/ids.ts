import { z } from 'zod'
import { SYNC_BRANCH_MAX } from './limits'

export const MACHINE_ID = /^[A-Za-z0-9_-]+$/

export const WIP_PREFIX = 'scherff/wip/'

function hasControlCharacter(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

export function validBranchName(name: string): boolean {
  return name.length > 0 && name.length <= SYNC_BRANCH_MAX && !name.includes(':') && !/^[+-]/.test(name) && !hasControlCharacter(name) && !name.includes('..')
}

export const branchNameSchema = z.string().refine(validBranchName)

export const objectIdSchema = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)

export const wipRefSchema = branchNameSchema.refine((ref) => ref.startsWith(WIP_PREFIX))
