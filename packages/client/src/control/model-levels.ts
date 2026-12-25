import { data } from '../dom'
import type { Shown } from '../dom'
import { ui } from '../i18n/ui'
import { modelName } from './server-chat'

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const

export type ModelLevel = (typeof LEVELS)[number]

export interface OfferedModel {
  id: string
  label: string
}

export interface ModelGroup {
  name: string
  levels: { id: string; level: ModelLevel | undefined }[]
}

function split(model: OfferedModel): { name: string; level: ModelLevel | undefined } {
  const name = modelName(model)
  const match = /^(.+) \(([^()]+)\)$/.exec(name)
  const level = LEVELS.find((known) => known === match?.[2]?.toLowerCase())
  return level === undefined ? { name, level } : { name: match?.[1] ?? name, level }
}

const rank = (level: ModelLevel | undefined): number => (level === undefined ? -1 : LEVELS.indexOf(level))

export function modelGroups(models: readonly OfferedModel[]): ModelGroup[] {
  const groups = new Map<string, ModelGroup>()
  for (const model of models) {
    const { name, level } = split(model)
    const group = groups.get(name) ?? { name, levels: [] }
    group.levels.push({ id: model.id, level })
    groups.set(name, group)
  }
  for (const group of groups.values()) group.levels.sort((a, b) => rank(a.level) - rank(b.level))
  return [...groups.values()]
}

export function nearestLevel(group: ModelGroup, level: ModelLevel | undefined): string | undefined {
  const pick = group.levels.find((entry) => entry.level === level) ?? group.levels.find((entry) => entry.level === 'medium') ?? group.levels[0]
  return pick?.id
}

export function levelName(level: ModelLevel): Shown {
  return ui(`models.level_${level}`)
}

export function modelTitle(models: readonly OfferedModel[], id: string): Shown {
  const model = models.find((entry) => entry.id === id)
  if (model === undefined) return data(id)
  const { name, level } = split(model)
  return data(level === undefined ? name : `${name} · ${levelName(level)}`)
}
