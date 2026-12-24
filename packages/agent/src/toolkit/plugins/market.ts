import { PLUGIN_MARKET_MAX, PLUGIN_NAME_MAX, PLUGIN_TEXT_MAX } from '@scherff/protocol'
import type { ToolkitMarket } from '@scherff/protocol'
import { z } from 'zod'
import { jsonAt, shortened } from './files'

const MARKET_FILE = '.claude-plugin/marketplace.json'

const entrySchema = z.looseObject({ name: z.string().min(1).max(PLUGIN_NAME_MAX), description: z.string().optional(), source: z.unknown() })
const marketSchema = z.object({
  name: z.string().default(''),
  metadata: z.looseObject({ pluginRoot: z.string().optional() }).optional(),
  plugins: z.array(z.unknown()),
})
const remoteSchema = z.object({
  source: z.enum(['github', 'url', 'git-subdir']),
  repo: z.string().optional(),
  url: z.string().optional(),
  path: z.string().optional(),
  ref: z.string().optional(),
  sha: z.string().optional(),
})

export type MarketEntry = z.infer<typeof entrySchema>

export interface PluginPlace {
  path: string
  elsewhere?: { url: string; ref: string }
}

export interface Market {
  name: string
  root: string
  entries: MarketEntry[]
}

const SHORTHAND = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const REF = /^[A-Za-z0-9][A-Za-z0-9._/@+-]*$/

export function marketAt(dir: string): Market | undefined {
  const parsed = marketSchema.safeParse(jsonAt(dir, MARKET_FILE))
  if (!parsed.success) return undefined
  const entries = parsed.data.plugins.flatMap((raw) => {
    const entry = entrySchema.safeParse(raw)
    return entry.success ? [entry.data] : []
  })
  return { name: parsed.data.name, root: parsed.data.metadata?.pluginRoot ?? '', entries }
}

export function placeOf(market: Market, entry: MarketEntry): PluginPlace | undefined {
  if (typeof entry.source === 'string') return { path: entry.source.startsWith('./') ? entry.source : `${market.root}/${entry.source}` }
  const parsed = remoteSchema.safeParse(entry.source)
  if (!parsed.success) return undefined
  const { repo, url: given = repo, path = '', ref, sha } = parsed.data
  const url = given !== undefined && SHORTHAND.test(given) ? `https://github.com/${given}` : given
  const wanted = sha ?? ref ?? 'HEAD'
  if (url?.startsWith('https://') !== true || !REF.test(wanted)) return undefined
  return { path, elsewhere: { url, ref: wanted } }
}

export function listed(market: Market): ToolkitMarket {
  return {
    name: market.name.slice(0, PLUGIN_NAME_MAX),
    plugins: market.entries.slice(0, PLUGIN_MARKET_MAX).map((entry) => ({
      name: entry.name,
      description: shortened(entry.description ?? '', PLUGIN_TEXT_MAX),
      supported: placeOf(market, entry) !== undefined,
    })),
  }
}
