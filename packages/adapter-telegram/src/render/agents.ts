import { formatDuration } from '@scherff/sdk'
import type { Block } from '@scherff/sdk'
import { ui } from '../i18n/ui'
import type { RenderContext } from './blocks'
import { clipEscaped } from './html'

type Subagents = Extract<Block, { type: 'subagents' }>
type Entry = Subagents['snapshot']['running'][number]

const LABEL_MAX = 120

function header(block: Subagents, ctx: RenderContext): string {
  const { snapshot, stopped } = block
  const parts = [
    snapshot.runningCount > 0 ? ui(ctx.locale, stopped ? 'subagents.stopped' : 'subagents.running', { count: String(snapshot.runningCount) }) : '',
    snapshot.finishedCount > 0 ? ui(ctx.locale, 'subagents.finished', { count: String(snapshot.finishedCount) }) : '',
  ]
  return `🤖 ${parts.filter((part) => part !== '').join(' · ')}`
}

function runningRow(branch: string, entry: Entry, block: Subagents, ctx: RenderContext): string {
  const { now } = block.snapshot
  const idle = formatDuration(now - entry.lastActivityAt, ctx.locale)
  const model = entry.model === undefined || entry.model === '' ? '' : ` · ${clipEscaped(entry.model, LABEL_MAX)}`
  const tool = entry.tool === undefined || entry.tool === '' ? '' : ` (${clipEscaped(entry.tool, LABEL_MAX)})`
  const activity = ui(ctx.locale, block.stopped ? 'subagents.active_stopped' : 'subagents.active', { idle })
  return `${branch} ${clipEscaped(entry.description, LABEL_MAX)}${model} · ${formatDuration(now - entry.startedAt, ctx.locale)} · ${activity}${tool}`
}

export function subagentsCard(block: Subagents, ctx: RenderContext): string {
  const { snapshot } = block
  if (snapshot.runningCount === 0 && snapshot.finishedCount === 0) return ui(ctx.locale, 'subagents.none')
  const hasFinished = snapshot.finished.length > 0
  const rows = snapshot.running.map((entry, i) => runningRow(i === snapshot.running.length - 1 && !hasFinished ? '└' : '├', entry, block, ctx))
  if (hasFinished) {
    const more = snapshot.finishedCount - snapshot.finished.length
    const labels = snapshot.finished.map((entry) => clipEscaped(entry.description, LABEL_MAX)).join(', ')
    rows.push(`└ ${ui(ctx.locale, 'subagents.finished_row', { labels: `${labels}${more > 0 ? ` +${String(more)}` : ''}` })}`)
  }
  return [header(block, ctx), ...rows].join('\n')
}
