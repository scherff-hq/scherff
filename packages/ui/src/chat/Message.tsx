import { messageTime, ui } from '@scherff/client'
import type { Locale, Message } from '@scherff/sdk/browser'
import { memo, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { StyleProp, ViewStyle } from 'react-native'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { fade, hoveredOf, slopFor } from '../list/touch'
import { data } from '../ui/data'
import { Icon } from '../ui/Icon'
import { Animate } from '../ui/Animate'
import { useLayout } from '../layout'
import { floating } from '../shell/floating'
import { useChatHooks } from './hooks'
import { Tail } from './Tail'
import { useHover } from './useHover'
import { Actions } from './Actions'
import { BlockView } from './Blocks'
import { BubbleContext } from './bubble-context'
import { PendingFailed } from './PendingActions'
import { blockEdges, place } from './spacing'
import { anywhere, text } from './text-styles'

type Tick = 'sending' | 'stored' | 'delivered'

const TICK_LABELS = { sending: 'chat.tick_sending', stored: 'chat.tick_stored', delivered: 'chat.tick_delivered' } as const
const TICK_ICONS = { sending: 'clock', stored: 'check', delivered: 'checks' } as const
function TickMark({ state }: { state: Tick }) {
  const size = state === 'sending' ? 13 : 15
  return (
    <View testID="tick" {...data({ state })} accessibilityLabel={ui(TICK_LABELS[state])} accessibilityRole="image" accessible style={styles.tick}>
      <Icon color={state === 'delivered' ? tokens.color.linkOut : tokens.color.metaOut} name={TICK_ICONS[state]} size={size} />
    </View>
  )
}

function Quoted({ own, quote, target }: { own: boolean; quote: string | undefined; target: string | undefined }) {
  const { jump } = useChatHooks()
  if (quote === undefined) return null
  return (
    <Text
      testID="quote"
      onPress={() => {
        if (target !== undefined) jump(target)
      }}
      numberOfLines={1}
      style={[styles.quote, { borderLeftColor: own ? tokens.color.quoteBarOut : tokens.color.accentL }, own && { color: tokens.color.onSel }]}
    >
      {quote}
    </Text>
  )
}

interface MetaProps {
  bare?: boolean | undefined
  color: string
  edited: boolean
  locale: Locale
  time: number
  children: ReactNode
}

function Meta({ bare, color, edited, locale, time, children }: MetaProps) {
  return (
    <View style={styles.meta}>
      {bare ? null : <Text style={[styles.metaText, { color }]}>{messageTime(locale, time)}</Text>}
      {edited && !bare ? <Text style={[styles.metaText, { color }]}>{ui('chat.edited')}</Text> : null}
      {children}
    </View>
  )
}

interface ShellProps {
  message: Message
  first: boolean
  last: boolean
  quote: string | undefined
  fresh?: boolean
  locale: Locale
  meta: ReactNode
  bare?: boolean | undefined
  footer?: ReactNode
  tools: boolean
  inset?: boolean
  state?: string
  held?: boolean
}

function Tools({ message, own, shown, held }: { message: Message; own: boolean; shown: boolean; held: boolean }) {
  const [armed, setArmed] = useState(held || shown)
  const [late, setLate] = useState(false)
  if (shown && !armed) {
    setLate(true)
    setArmed(true)
  }
  if (!armed) return <View testID="tools" style={[styles.tools, { width: own ? 64 : 30, height: 30, opacity: 0, pointerEvents: 'none' }]} />
  return <ToolsLive held={held} late={late} message={message} own={own} shown={shown} />
}

function ToolsLive({ message, own, shown, held, late }: { message: Message; own: boolean; shown: boolean; held: boolean; late: boolean }) {
  const { reply, edit } = useChatHooks()
  const [seen, setSeen] = useState(!late)
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setSeen(true)
    })
    return () => {
      cancelAnimationFrame(frame)
    }
  }, [])
  const live = shown && seen && !held
  return (
    <View
      testID="tools"
      style={[
        styles.tools,
        fade('opacity', motion.transitions.messageTools[0]?.duration ?? 0, 'ease'),
        {
          opacity: live ? 1 : 0,
          pointerEvents: live ? 'auto' : 'none',
          transform: [{ scale: live ? 1 : 0.9 }],
          transformOrigin: own ? 'right center' : 'left center',
        },
      ]}
    >
      <Pressable
        testID="tool-reply"
        role="button"
        accessibilityLabel={ui('chat.reply')}
        aria-label={ui('chat.reply')}
        onPress={() => {
          reply(message)
        }}
        hitSlop={slopFor(30)}
        style={(state) => [styles.tool, hoveredOf(state) && styles.toolHot]}
      >
        {(state) => <Icon color={hoveredOf(state) ? tokens.color.text : tokens.color.dim} name="reply" size={18} />}
      </Pressable>
      {own ? (
        <Pressable
          testID="tool-edit"
          role="button"
          accessibilityLabel={ui('chat.edit')}
          aria-label={ui('chat.edit')}
          onPress={() => {
            edit(message)
          }}
          hitSlop={slopFor(30)}
          style={(state) => [styles.tool, hoveredOf(state) && styles.toolHot]}
        >
          {(state) => <Icon color={hoveredOf(state) ? tokens.color.text : tokens.color.dim} name="edit" size={18} />}
        </Pressable>
      ) : null}
    </View>
  )
}

function Who({ message }: { message: Message }) {
  return message.author.kind === 'plugin' ? (
    <Text testID="who" style={styles.who}>
      {message.author.plugin}
    </Text>
  ) : null
}

function Blocks({ message }: { message: Message }) {
  const placed = place(message.blocks.map(blockEdges), true)
  const only = message.blocks[0]
  if (message.blocks.length === 1 && only !== undefined)
    return (
      <View style={placed[0]}>
        <BlockView block={only} message={message} />
      </View>
    )
  return (
    <View>
      {message.blocks.map((block, at) => (
        <View key={at} style={placed[at]}>
          <BlockView block={block} message={message} />
        </View>
      ))}
    </View>
  )
}

function Bubble({ flash, style, children }: { flash: boolean; style: StyleProp<ViewStyle>; children: ReactNode }) {
  if (flash)
    return (
      <Animate name="messageFlash" testID="bubble" style={style}>
        {children}
      </Animate>
    )
  return (
    <View testID="bubble" style={style}>
      {children}
    </View>
  )
}

export function bubbleStyle(own: boolean, last: boolean) {
  return [styles.bubble, anywhere, own ? styles.own : styles.other, styles.shadow, last && (own ? styles.cornerOut : styles.cornerIn)]
}

function rowData(id: string, own: boolean, fresh: boolean | undefined, state: string | undefined) {
  return data({ id, own: String(own), fresh: String(fresh === true), ...(state === undefined ? {} : { state }) })
}

function Shell({ message, first, last, quote, locale, meta, bare, footer, tools, inset = true, fresh, state, held }: ShellProps) {
  const own = message.author.kind === 'user'
  const metaColor = own ? tokens.color.metaOut : tokens.color.metaIn
  const narrow = useLayout().mode === 'narrow'
  const { flashed } = useChatHooks()
  const hover = useHover()
  const flash = flashed === message.id
  const row = (
    <BubbleContext.Provider value={{ own, locale, id: message.id }}>
      <View
        testID="message"
        {...rowData(message.id, own, fresh, state)}
        {...hover.props}
        style={[
          styles.row,
          own ? styles.end : styles.start,
          {
            marginTop: first ? 8 : 2,
            maxWidth: narrow ? floating.narrow.messageMaxWidth : floating.messageMaxWidth,
            paddingHorizontal: narrow && inset ? floating.narrow.messagesPaddingHorizontal : 0,
          },
        ]}
      >
        <View style={[styles.column, own ? styles.columnEnd : styles.columnStart]}>
          <Bubble flash={flash} style={bubbleStyle(own, last)}>
            {last ? <Tail color={own ? tokens.color.out : tokens.color.in} own={own} /> : null}
            <Who message={message} />
            <Quoted own={own} quote={quote} target={message.replyTo} />
            <Blocks message={message} />
            <Meta bare={bare} color={metaColor} edited={message.editedAt !== undefined} locale={locale} time={message.createdAt}>
              {meta}
            </Meta>
          </Bubble>
          {footer}
        </View>
        {tools ? <Tools held={held === true} message={message} own={own} shown={hover.on || hover.always} /> : null}
      </View>
    </BubbleContext.Provider>
  )
  return fresh === true ? <Animate name={own ? 'messageEnterOut' : 'messageEnterIn'}>{row}</Animate> : row
}

interface MessageProps {
  message: Message
  first: boolean
  last: boolean
  quote: string | undefined
  fresh?: boolean
  locale: Locale
  pendingKey?: number | undefined
  failed?: boolean
  tools?: boolean
  inset?: boolean
}

export const MessageBubble = memo(function MessageBubble({ message, pendingKey, failed, tools = true, ...rest }: MessageProps) {
  if (pendingKey !== undefined) {
    const meta = failed === true ? <PendingFailed itemKey={pendingKey} /> : <TickMark state="sending" />
    return <Shell held bare={failed === true} message={message} meta={meta} state={failed === true ? 'failed' : 'sending'} {...rest} quote={undefined} tools />
  }
  const tick = message.author.kind === 'user' && message.delivery !== undefined ? <TickMark state={message.delivery} /> : null
  const footer = message.actions.length > 0 ? <Actions locale={rest.locale} message={message} /> : undefined
  return <Shell message={message} meta={tick} {...rest} footer={footer} tools={tools} />
})

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, minWidth: 0 },
  start: { alignItems: 'flex-start', alignSelf: 'flex-start' },
  end: { alignItems: 'flex-end', alignSelf: 'flex-end', flexDirection: 'row-reverse' },
  column: { minWidth: 0, flexShrink: 1, flexDirection: 'column', alignItems: 'stretch' },
  columnStart: { alignSelf: 'flex-start' },
  columnEnd: { alignSelf: 'flex-end' },
  bubble: { minWidth: 64, paddingVertical: 6, paddingHorizontal: 8, borderRadius: 12, maxWidth: '100%' },
  own: { backgroundColor: tokens.color.out },
  other: { backgroundColor: tokens.color.in },
  shadow: { boxShadow: `0 1px 1px ${tokens.shadow.textShadow}` },
  cornerIn: { borderBottomLeftRadius: 4 },
  cornerOut: { borderBottomRightRadius: 4 },
  who: { color: tokens.color.accentL, fontFamily: tokens.font.family, fontWeight: '500', fontSize: 13, lineHeight: 17 },
  quote: {
    ...text.body,
    marginBottom: 4,
    paddingVertical: 2,
    paddingHorizontal: 8,
    borderLeftWidth: 3,
    borderRadius: 4,
    fontSize: 14,
    lineHeight: 18,
  },
  meta: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 6, marginTop: 2 },
  metaText: { fontFamily: tokens.font.family, fontSize: 12, lineHeight: 16 },
  tick: { width: 15, alignItems: 'center', justifyContent: 'center' },
  tools: { flexDirection: 'row', gap: 4 },
  tool: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: tokens.color.panel,
    boxShadow: `0 1px 4px ${tokens.shadow.shadow}`,
  },
  toolHot: { backgroundColor: tokens.color.hover2 },
})
