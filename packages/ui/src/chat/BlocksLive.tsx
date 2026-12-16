import { formatDuration } from '@scherff/sdk/browser'
import type { Block } from '@scherff/sdk/browser'
import { notice, ui } from '@scherff/client'
import type { Shown } from '@scherff/client'
import { StyleSheet, Text, View } from 'react-native'
import { data } from '../ui/data'
import { tokens } from '../theme/tokens'
import { useBubble } from './bubble-context'
import { Pre } from './Scrolling'
import { anywhere, text } from './text-styles'

type Of<T extends Block['type']> = Extract<Block, { type: T }>

const accent = { color: tokens.color.accentL, fontFamily: tokens.font.family, fontWeight: '500' } as const

export function QuestionBlock({ block }: { block: Of<'question'> }) {
  return (
    <View style={styles.stack}>
      {block.header === undefined ? null : <Text style={[text.body, accent]}>{block.header}</Text>}
      <Text selectable style={text.body}>
        {block.question}
      </Text>
      {block.preview === '' ? null : <Pre>{block.preview}</Pre>}
      <View>
        {block.options.map((option, at) => (
          <View
            key={at}
            testID="option"
            {...data({ state: block.selected.includes(at) ? 'on' : 'off' })}
            style={[styles.option, block.selected.includes(at) && { backgroundColor: tokens.color.accentBg }]}
          >
            <Text style={[text.body, text.bold]}>{option.label}</Text>
            {option.description === undefined ? null : <Text style={text.dim}>{option.description}</Text>}
          </View>
        ))}
      </View>
      {block.answer === undefined ? null : <Text style={text.dim}>{ui('question.answered', { answer: block.answer })}</Text>}
    </View>
  )
}

const STATE_COLORS = { open: tokens.color.warn, allowed: tokens.color.live, denied: tokens.color.err, closed: undefined } as const

function resolution(locale: Parameters<typeof notice>[0], block: Of<'permission'>): Shown {
  if (block.state === 'open') return ui('permission.open')
  if (block.chosen !== undefined) return block.chosen as Shown
  if (block.note !== undefined) return notice(locale, block.note)
  return ui(`permission.${block.state}`)
}

export function PermissionBlock({ block }: { block: Of<'permission'> }) {
  const { locale } = useBubble()
  return (
    <View testID="permission" {...data({ state: block.state })} style={styles.stack}>
      <View style={styles.permission}>
        <Text style={[text.body, text.bold]}>{block.tool}</Text>
        <Text selectable style={[text.body, styles.grow, anywhere]}>
          {block.description}
        </Text>
      </View>
      {block.preview === '' ? null : <Pre>{block.preview}</Pre>}
      <Text testID="pstate" style={[text.body, STATE_COLORS[block.state] === undefined ? null : { color: STATE_COLORS[block.state] }]}>
        {resolution(locale, block)}
      </Text>
    </View>
  )
}

function agentLine(entry: Of<'subagents'>['snapshot']['running'][number], ms: number, locale: Parameters<typeof formatDuration>[1]) {
  const detail = [entry.agentType, entry.model, entry.tool, formatDuration(ms, locale)].filter((part) => part !== undefined && part !== '').join(' · ')
  return (
    <View key={entry.description + detail} style={styles.agent}>
      <Text style={[text.body, text.bold, anywhere, styles.shrink]}>{entry.description}</Text>
      <Text style={[text.dim, styles.shrink]}>{detail}</Text>
    </View>
  )
}

export function SubagentsBlock({ block }: { block: Of<'subagents'> }) {
  const { locale } = useBubble()
  const { snapshot } = block
  if (snapshot.runningCount === 0 && snapshot.finishedCount === 0) return <Text style={text.body}>{ui('subagents.none')}</Text>
  const summary = [ui('subagents.running', { count: snapshot.runningCount }), ui('subagents.finished', { count: snapshot.finishedCount })]
  if (block.stopped) summary.push(ui('subagents.stopped'))
  return (
    <View style={styles.stack}>
      <Text style={[text.body, accent]}>{summary.join(' · ')}</Text>
      <View>
        {snapshot.running.map((entry) => agentLine(entry, snapshot.now - entry.startedAt, locale))}
        {snapshot.finished.map((entry) => agentLine(entry, entry.lastActivityAt - entry.startedAt, locale))}
      </View>
    </View>
  )
}

export function HeldBlock({ block }: { block: Of<'held'> }) {
  const { locale } = useBubble()
  const flagged = new Set(block.similar.flat())
  const head = notice(locale, block.stalled ? 'held_stalled' : 'held_header', { count: block.entries.length, provider: block.provider })
  return (
    <View style={styles.stack}>
      <Text style={[text.body, accent]}>{head}</Text>
      <View style={styles.list}>
        {block.entries.map((entry, at) => (
          <View key={entry.id} testID="held-row" {...data({ similar: String(flagged.has(at)) })} style={styles.heldRow}>
            <Text style={[text.body, styles.number, flagged.has(at) && { color: tokens.color.warn }]}>{`${String(at + 1)}.`}</Text>
            <Text selectable style={[text.body, styles.grow, flagged.has(at) && { color: tokens.color.warn }]}>
              {entry.text}
            </Text>
          </View>
        ))}
      </View>
      {block.similar.map(([a, b]) => (
        <Text key={`${String(a)}-${String(b)}`} style={[text.body, { color: tokens.color.warn }]}>
          {notice(locale, 'held_similar', { a: a + 1, b: b + 1 })}
        </Text>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  stack: { gap: 6 },
  grow: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  shrink: { flexShrink: 1, minWidth: 0 },
  option: { paddingVertical: 6, paddingHorizontal: 8, borderRadius: 8, backgroundColor: tokens.color.ruleSoft },
  permission: { flexDirection: 'row', gap: 8 },
  agent: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  list: { paddingLeft: 0 },
  heldRow: { flexDirection: 'row' },
  number: { width: 20, paddingRight: 4, textAlign: 'right' },
})
