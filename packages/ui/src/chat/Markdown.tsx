import { codeRunLine, decodeEntities, isSafeHref, lexMarkdown } from '@scherff/client'
import type { MarkdownToken, MarkdownTokens } from '@scherff/client'
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useHost } from '../host'
import { tokens as theme } from '../theme/tokens'
import { useBubble } from './bubble-context'
import { CodeRun, RUN_INSET, useCodeRun } from './CodeRun'
import { Pre, Table } from './Scrolling'
import { headingSize, LINE_RATIO, place, tokenEdges } from './spacing'
import { MONO, text } from './text-styles'

const DRAWN = new Set(['paragraph', 'text', 'heading', 'blockquote', 'list', 'code', 'table', 'hr', 'html'])
const WRAP = { strong: text.bold, em: text.italic, del: text.strike } as const

function Inline({ tokens }: { tokens: MarkdownToken[] }) {
  const { own } = useBubble()
  return <>{tokens.map((token, at) => inline(token, at, own))}</>
}

function inline(token: MarkdownToken, key: number, own: boolean): ReactNode {
  switch (token.type) {
    case 'text': {
      const value = token as MarkdownTokens.Text
      return value.tokens === undefined ? leaf(token) : <Inline key={key} tokens={value.tokens} />
    }
    case 'strong':
    case 'em':
    case 'del':
      return (
        <Text key={key} style={WRAP[token.type]}>
          <Inline tokens={(token as MarkdownTokens.Strong).tokens} />
        </Text>
      )
    case 'codespan':
      return (
        <Text key={key} style={styles.codespan}>
          {(token as MarkdownTokens.Codespan).text}
        </Text>
      )
    case 'link':
      return <LinkText key={key} link={token as MarkdownTokens.Link} own={own} />
    case 'checkbox':
    case 'space':
      return null
    default:
      return leaf(token)
  }
}

function leaf(token: MarkdownToken): string {
  if (token.type === 'br') return '\n'
  if (token.type === 'image') {
    const image = token as MarkdownTokens.Image
    return image.text !== '' ? image.text : (image.title ?? '')
  }
  const value = 'text' in token && typeof token.text === 'string' ? token.text : ''
  return token.type === 'text' && (token as MarkdownTokens.Text).escaped !== true ? decodeEntities(value) : value
}

function LinkText({ link, own }: { link: MarkdownTokens.Link; own: boolean }) {
  const host = useHost()
  const [hot, setHot] = useState(false)
  const children = <Inline tokens={link.tokens} />
  if (!isSafeHref(link.href)) return children
  const color = own ? theme.color.linkOut : theme.color.accentL
  return (
    <Text
      accessibilityRole="link"
      onPress={() => {
        host.openUrl(link.href)
      }}
      {...({
        onMouseEnter: () => {
          setHot(true)
        },
        onMouseLeave: () => {
          setHot(false)
        },
      } as object)}
      style={{ color, textDecorationLine: own || hot ? 'underline' : 'none' }}
    >
      {children}
    </Text>
  )
}

const DISABLED_BOX = '#d3d3d3'
const DISABLED_CHECKED = '#a9a9a9'
const DISABLED_BORDER = '#8f8f8f'

function Box({ checked }: { checked: boolean }) {
  return (
    <View
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled: true }}
      style={[styles.box, { backgroundColor: checked ? DISABLED_CHECKED : DISABLED_BOX }]}
    >
      {checked ? <View style={styles.tick} /> : null}
    </View>
  )
}

function Item({ item, marker }: { item: MarkdownTokens.ListItem; marker: string }) {
  const box = item.tokens.find((token) => token.type === 'checkbox') as MarkdownTokens.Checkbox | undefined
  const rest = item.tokens.filter((token) => token.type !== 'checkbox')
  return (
    <View style={styles.item}>
      <Text style={[text.body, styles.marker]} testID="marker">
        {marker}
      </Text>
      {box === undefined ? null : <Box checked={box.checked} />}
      <View style={styles.itemBody}>
        <Blocks tokens={rest} />
      </View>
    </View>
  )
}

function List({ list }: { list: MarkdownTokens.List }) {
  const start = typeof list.start === 'number' ? list.start : 1
  return (
    <View>
      {list.items.map((item, at) => (
        <Item item={item} key={at} marker={list.ordered ? `${String(start + at)}.` : '•'} />
      ))}
    </View>
  )
}

function Heading({ heading }: { heading: MarkdownTokens.Heading }) {
  const size = headingSize(heading.depth)
  const { own } = useBubble()
  return (
    <Text
      accessibilityRole="header"
      selectable
      style={[text.body, text.bold, { fontSize: size, lineHeight: size * LINE_RATIO, color: own ? theme.color.onSel : theme.color.text }]}
    >
      <Inline tokens={heading.tokens} />
    </Text>
  )
}

function Quote({ quote }: { quote: MarkdownTokens.Blockquote }) {
  const { own } = useBubble()
  return (
    <View style={[styles.quote, { borderLeftColor: own ? theme.color.quoteBarOut : theme.color.accentL }]}>
      <Blocks keepEnds tokens={quote.tokens} />
    </View>
  )
}

function Grid({ table }: { table: MarkdownTokens.Table }) {
  return (
    <Table
      align={table.align}
      header={table.header.map((cell, column) => (
        <Inline key={column} tokens={cell.tokens} />
      ))}
      rows={table.rows.map((row) => row.map((cell, column) => <Inline key={column} tokens={cell.tokens} />))}
    />
  )
}

function Paragraph({ tokens }: { tokens: MarkdownToken[] }) {
  const { own } = useBubble()
  return (
    <Text selectable style={[text.body, own && { color: theme.color.onSel }]}>
      <Inline tokens={tokens} />
    </Text>
  )
}

function Code({ code }: { code: MarkdownTokens.Code }) {
  const press = useCodeRun(codeRunLine(code.lang, code.text))
  return (
    <View>
      <Pre accent inset={press === undefined ? 0 : RUN_INSET}>
        {code.text}
      </Pre>
      {press === undefined ? null : <CodeRun press={press} />}
    </View>
  )
}

function block(token: MarkdownToken, key: number): ReactNode {
  switch (token.type) {
    case 'paragraph':
    case 'text': {
      const value = token as { tokens?: MarkdownToken[]; text: string }
      return <Paragraph key={key} tokens={value.tokens ?? [{ type: 'text', raw: value.text, text: value.text, escaped: true }]} />
    }
    case 'heading':
      return <Heading heading={token as MarkdownTokens.Heading} key={key} />
    case 'blockquote':
      return <Quote key={key} quote={token as MarkdownTokens.Blockquote} />
    case 'list':
      return <List key={key} list={token as MarkdownTokens.List} />
    case 'code':
      return <Code key={key} code={token as MarkdownTokens.Code} />
    case 'table':
      return <Grid key={token.raw} table={token as MarkdownTokens.Table} />
    case 'hr':
      return <View key={key} style={styles.rule} />
    case 'html':
      return <Paragraph key={key} tokens={[{ type: 'text', raw: '', text: (token as MarkdownTokens.HTML).text, escaped: true }]} />
    default:
      return null
  }
}

function Blocks({ tokens, keepEnds = false }: { tokens: MarkdownToken[]; keepEnds?: boolean }) {
  const shown = tokens.filter((token) => DRAWN.has(token.type))
  const placed = place(shown.map(tokenEdges), keepEnds)
  if (shown.length === 1 && shown[0] !== undefined) return <View style={placed[0]}>{block(shown[0], 0)}</View>
  return (
    <View>
      {shown.map((token, at) => (
        <View key={at} style={placed[at]}>
          {block(token, at)}
        </View>
      ))}
    </View>
  )
}

export function Markdown({ source }: { source: string }) {
  const tokens = useMemo(() => lexMarkdown(source), [source])
  return <Blocks tokens={tokens} />
}

const styles = StyleSheet.create({
  codespan: { fontFamily: MONO, fontSize: 14.4, color: theme.color.codeText, backgroundColor: theme.color.code },
  quote: {
    paddingVertical: 2,
    paddingHorizontal: 10,
    borderLeftWidth: 3,
    borderTopRightRadius: 6,
    borderBottomRightRadius: 6,
    backgroundColor: theme.color.quoteBg,
  },
  item: { flexDirection: 'row', alignItems: 'flex-start' },
  marker: { width: 40, paddingRight: 8, textAlign: 'right', fontFamily: theme.font.family },
  itemBody: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  box: {
    width: 13,
    height: 13,
    marginTop: 4,
    marginRight: 4,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: DISABLED_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tick: { width: 4, height: 8, marginTop: -1, borderRightWidth: 2, borderBottomWidth: 2, borderColor: '#ffffff', transform: [{ rotate: '45deg' }] },
  rule: { height: 1, backgroundColor: theme.color.rule },
})
