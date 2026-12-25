import type { ProviderModel } from '@scherff/protocol'

export const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

const NAMES = ['Opus', 'Fable', 'Sonnet', 'Haiku'] as const

type ClaudeEffort = (typeof CLAUDE_EFFORTS)[number]

export interface ClaudeModel {
  id: string
  effort: ClaudeEffort
}

const idOf = (name: string, effort: ClaudeEffort): string => `${name}[${effort}]`

const effortOf = (value: string | undefined): ClaudeEffort | undefined => CLAUDE_EFFORTS.find((known) => known === value)

export const CLAUDE_MODELS: ProviderModel[] = NAMES.flatMap((name) =>
  CLAUDE_EFFORTS.map((effort) => ({ id: idOf(name.toLowerCase(), effort), label: `${name} (${effort})` })),
)

export const modelNameOf = (id: string): string => NAMES.find((name) => name.toLowerCase() === id) ?? id

export function claudeModel(id: string): ClaudeModel | undefined {
  if (!CLAUDE_MODELS.some((model) => model.id === id)) return undefined
  const match = /^(\w+)\[(\w+)\]$/.exec(id)
  const effort = effortOf(match?.[2])
  return match?.[1] === undefined || effort === undefined ? undefined : { id: match[1], effort }
}

export function claudeModelId(model: string | undefined, effort: string | undefined): string | undefined {
  const name = NAMES.map((known) => known.toLowerCase()).find((known) => model === known || model?.startsWith(`claude-${known}-`) === true)
  const level = effortOf(effort)
  return name === undefined || level === undefined ? undefined : idOf(name, level)
}
