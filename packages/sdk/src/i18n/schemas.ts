import { z } from 'zod'
import { NOTICE_CODES } from './keys'
import type { NoticeCode } from './keys'

const CODE_SET: ReadonlySet<string> = new Set(NOTICE_CODES)

export const noticeCodeSchema = z.string().refine((value): value is NoticeCode => CODE_SET.has(value))

export const noticeParamsSchema = z.record(z.string(), z.union([z.string(), z.number()]))
