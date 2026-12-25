import { MAX_PERMISSION_OPTIONS, PERMISSION_OPTION_KINDS, PERMISSION_OPTION_NAME_MAX, type PermissionOption } from '@scherff/protocol'
import { z } from 'zod'
import { contentText } from './updates'

const paramsSchema = z.looseObject({
  toolCall: z.looseObject({
    toolCallId: z.string().optional(),
    title: z.string().optional(),
    kind: z.string().optional(),
    rawInput: z.unknown().optional(),
    content: z
      .array(
        z.looseObject({
          type: z.string(),
          path: z.string().optional(),
          newText: z.string().optional(),
          content: z.looseObject({ type: z.string(), text: z.string().optional() }).optional(),
        }),
      )
      .nullish(),
  }),
  options: z.array(z.looseObject({ optionId: z.string().min(1), name: z.string(), kind: z.string() })),
})

export interface Outcome {
  outcome: { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' }
}

export const CANCELLED: Outcome = { outcome: { outcome: 'cancelled' } }

export interface AskedPermission {
  toolName: string
  description: string
  preview: string
  options: PermissionOption[]
}

const isKind = (kind: string): kind is PermissionOption['kind'] => (PERMISSION_OPTION_KINDS as readonly string[]).includes(kind)

function previewOf(call: AskedCall): string {
  const text = contentText(call.content)
  if (text !== '') return text
  if (call.rawInput === undefined || call.rawInput === null) return ''
  return typeof call.rawInput === 'string' ? call.rawInput : JSON.stringify(call.rawInput)
}

export interface KnownCall {
  title?: string | undefined
  rawInput?: unknown
}

type AskedCall = z.infer<typeof paramsSchema>['toolCall']

function completed(asked: AskedCall, known: (id: string) => KnownCall | undefined): AskedCall {
  const earlier = asked.toolCallId === undefined ? undefined : known(asked.toolCallId)
  return { ...asked, title: asked.title ?? earlier?.title, rawInput: asked.rawInput ?? earlier?.rawInput }
}

export function parsePermission(params: unknown, known: (id: string) => KnownCall | undefined = () => undefined): AskedPermission | undefined {
  const parsed = paramsSchema.safeParse(params)
  if (!parsed.success) return undefined
  const { options } = parsed.data
  const toolCall = completed(parsed.data.toolCall, known)
  const offered: PermissionOption[] = []
  for (const option of options) {
    if (isKind(option.kind) && option.name !== '')
      offered.push({ optionId: option.optionId, name: option.name.slice(0, PERMISSION_OPTION_NAME_MAX), kind: option.kind })
  }
  if (offered.length === 0) return undefined
  return {
    toolName: toolCall.kind ?? toolCall.title ?? '',
    description: toolCall.title ?? toolCall.kind ?? '',
    preview: previewOf(toolCall),
    options: offered.slice(0, MAX_PERMISSION_OPTIONS),
  }
}

export function chosenOutcome(options: PermissionOption[], behavior: 'allow' | 'deny', optionId: string | undefined): Outcome | undefined {
  if (optionId !== undefined) {
    const option = options.find((o) => o.optionId === optionId)
    return option === undefined ? undefined : { outcome: { outcome: 'selected', optionId } }
  }
  const kind = (wanted: PermissionOption['kind']) => options.find((o) => o.kind === wanted)
  const option = behavior === 'allow' ? kind('allow_once') : (kind('reject_once') ?? kind('reject_always'))
  if (option !== undefined) return { outcome: { outcome: 'selected', optionId: option.optionId } }
  return behavior === 'allow' ? undefined : CANCELLED
}
