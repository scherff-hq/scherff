import { fileSize, notice, ui } from '@scherff/client'
import { formatContext } from '@scherff/sdk/browser'
import type { Block, Message } from '@scherff/sdk/browser'
import { useRef } from 'react'
import type { ComponentRef } from 'react'
import { Image, Pressable, StyleSheet, Text, View } from 'react-native'
import type { ImageLoadEvent } from 'react-native'
import { useDownload } from '../viewer/use-download'
import { useChatHooks } from './hooks'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'
import { data } from '../ui/data'
import { Icon } from '../ui/Icon'
import { useFileUrl } from '../ui/useFileUrl'
import { useBubble } from './bubble-context'
import { HeldBlock, PermissionBlock, QuestionBlock, SubagentsBlock } from './BlocksLive'
import { Markdown } from './Markdown'
import { Pre, Table } from './Scrolling'
import { text } from './text-styles'
import { RASTER } from '../viewer/items'
import { measureThumb } from '../viewer/thumb'
import { containIn, naturalOf, rememberNatural } from '../viewer/thumbs'

type Of<T extends Block['type']> = Extract<Block, { type: T }>

const CALL_COLORS = { running: tokens.color.warn, done: tokens.color.live, error: tokens.color.err } as const

function Status({ block }: { block: Of<'status'> }) {
  return (
    <View>
      {block.calls.map((call) => {
        const state = <Text style={[text.body, { color: CALL_COLORS[call.state] }]}>{ui(`status.${call.state}`)}</Text>
        return (
          <View key={call.id} testID="call" {...data({ state: call.state })} style={styles.call}>
            <Text style={[text.body, text.bold]}>{call.tool}</Text>
            <Text style={[text.body, styles.grow]}>{call.summary}</Text>
            {call.state === 'running' ? (
              <Animate name="statusPulse" testID="pulse">
                {state}
              </Animate>
            ) : (
              state
            )}
          </View>
        )
      })}
    </View>
  )
}

function Caption({ block, own }: { block: Of<'file'>; own: boolean }) {
  if (block.caption === undefined || block.caption === '') return null
  return (
    <Text selectable style={[text.body, styles.caption, own && { color: tokens.color.onSel }]}>
      {block.caption}
    </Text>
  )
}

function Picture({ block, message }: { block: Of<'file'>; message: Message }) {
  const { own } = useBubble()
  const { openImage } = useChatHooks()
  const url = useFileUrl(block.fileId, true)
  const box = useRef<ComponentRef<typeof View>>(null)
  const loaded = (event: ImageLoadEvent): void => {
    const { width, height } = event.nativeEvent.source
    rememberNatural(block.fileId, { w: width, h: height })
  }
  return (
    <View testID="file-image">
      <Pressable
        ref={box}
        accessibilityLabel={block.name}
        aria-label={block.name}
        onPress={() => {
          measureThumb(box.current, (found) => {
            openImage(message, block, found === undefined ? undefined : containIn(found, naturalOf(block.fileId)))
          })
        }}
        style={styles.picture}
      >
        {url === undefined ? null : <Image accessibilityLabel={block.name} onLoad={loaded} resizeMode="contain" source={{ uri: url }} style={styles.image} />}
      </Pressable>
      <Caption block={block} own={own} />
    </View>
  )
}

function File({ block, message }: { block: Of<'file'>; message: Message }) {
  const { own } = useBubble()
  const download = useDownload()
  if (RASTER.has(block.mime)) return <Picture block={block} message={message} />
  return (
    <View testID="file-link">
      <Pressable
        accessibilityLabel={block.name}
        aria-label={block.name}
        role="link"
        onPress={() => {
          download(block.fileId, block.name)
        }}
        style={styles.file}
      >
        <View style={[styles.fileIcon, { backgroundColor: own ? tokens.color.glass : tokens.color.accent }]}>
          <Icon color={tokens.color.text} name="file" size={26} width={1.6} />
        </View>
        <View style={styles.grow}>
          <Text selectable style={[text.body, text.bold, own && { color: tokens.color.onSel }]}>
            {block.name}
          </Text>
          <Text style={styles.fileSize}>{fileSize(block.size)}</Text>
        </View>
      </Pressable>
      <Caption block={block} own={own} />
    </View>
  )
}

function Context({ block }: { block: Of<'context'> }) {
  const { locale } = useBubble()
  if (block.limit <= 0) return <Text style={styles.small}>{String(block.used)}</Text>
  const percent = Math.min(100, Math.round((block.used / block.limit) * 100))
  return (
    <View style={styles.context}>
      <View testID="gauge" style={styles.gauge}>
        <View testID="gauge-fill" {...data({ percent: String(percent) })} style={[styles.fill, { width: `${String(percent)}%` }]} />
      </View>
      <Text selectable style={styles.small}>
        {formatContext(block.used, block.limit, locale)}
      </Text>
    </View>
  )
}

function Quote({ block }: { block: Of<'quote'> }) {
  return (
    <View style={styles.quote}>
      <Text selectable style={[text.body, text.italic]}>
        {block.text}
      </Text>
    </View>
  )
}

function Fallback() {
  return <Text style={[text.body, { color: tokens.color.dim }]}>{ui('app.block_unknown')}</Text>
}

export function BlockView({ block, message }: { block: Block; message: Message }) {
  const { locale } = useBubble()
  switch (block.type) {
    case 'markdown':
      return <Markdown source={block.text} />
    case 'code':
    case 'screen':
      return <Pre>{block.text}</Pre>
    case 'quote':
      return <Quote block={block} />
    case 'table':
      return <Table align={[]} header={block.header} rows={block.rows} />
    case 'question':
      return <QuestionBlock block={block} />
    case 'permission':
      return <PermissionBlock block={block} />
    case 'status':
      return <Status block={block} />
    case 'file':
      return <File block={block} message={message} />
    case 'notice':
      return <Text style={[text.body, { color: tokens.color.dim }]}>{notice(locale, block.code, block.params)}</Text>
    case 'context':
      return <Context block={block} />
    case 'subagents':
      return <SubagentsBlock block={block} />
    case 'held':
      return <HeldBlock block={block} />
    default:
      return <Fallback />
  }
}

const styles = StyleSheet.create({
  grow: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  call: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  file: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  fileIcon: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  fileSize: { color: tokens.color.fileSub, fontFamily: tokens.font.family, fontSize: 13, lineHeight: 17 },
  caption: { marginTop: 4 },
  picture: { maxWidth: 320, width: '100%', height: 320, borderRadius: 8, backgroundColor: tokens.color.imgBg, overflow: 'hidden', cursor: 'zoom-in' } as never,
  image: { width: '100%', height: '100%' },
  context: { gap: 4 },
  small: { color: tokens.color.dim, fontFamily: tokens.font.family, fontSize: 13, lineHeight: 17 },
  gauge: { height: 6, borderRadius: 3, backgroundColor: tokens.color.rule, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: tokens.color.accent },
  quote: {
    marginVertical: 0,
    paddingVertical: 2,
    paddingHorizontal: 10,
    borderLeftWidth: 3,
    borderLeftColor: tokens.color.accentL,
    borderTopRightRadius: 6,
    borderBottomRightRadius: 6,
    backgroundColor: tokens.color.quoteBg,
  },
})
