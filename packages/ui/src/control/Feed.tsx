import { useCallback, useEffect, useRef, useState } from 'react'
import type { ComponentRef } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { ApiFailure, controlOf, groupFlags, hiddenInChat, mergeMessages, ui } from '@scherff/client'
import type { State } from '@scherff/client'
import type { Message } from '@scherff/sdk/browser'
import { MessageBubble } from '../chat/Message'
import { useStateVersion } from '../list/useVersion'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { hoveredOf } from '../list/touch'
import { ControlReply } from './ControlReply'
import { useReveal } from './reveal'

function needsAction(message: Message): boolean {
  return message.actions.some((row) => row.length > 0)
}

function current(state: State, id: string, seen: string): Message[] {
  const list = (state.messages.get(id) ?? []).filter((message) => message.deletedAt === undefined && !hiddenInChat(state, message))
  const latest = list.at(-1)
  return list.filter((message) => needsAction(message) || (message === latest && message.id > seen))
}

function idsOf(list: Message[]): string {
  return list.map((message) => message.id).join(',')
}

function setOf(ids: string): Set<string> {
  return new Set(ids === '' ? [] : ids.split(','))
}

function Item({
  message,
  first,
  last,
  locale,
  fresh,
}: {
  message: Message
  first: boolean
  last: boolean
  locale: State['locale']
  fresh: boolean
}): React.JSX.Element {
  const reveal = useReveal()
  const ref = useRef<ComponentRef<typeof View>>(null)
  useEffect(() => {
    if (fresh) reveal(ref.current)
  }, [fresh, reveal])
  return (
    <View ref={ref} testID="feed-item" {...data({ id: message.id })}>
      <MessageBubble first={first} last={last} locale={locale} message={message} quote={undefined} tools={false} inset={false} />
    </View>
  )
}

function useReadMark(id: string | undefined): void {
  const { state, api } = useSession()
  const marked = useRef('')
  const newestId = id === undefined ? undefined : (state.messages.get(id) ?? []).at(-1)?.id
  useEffect(() => {
    if (id === undefined || newestId === undefined) return
    if (newestId <= (state.readState.get(id)?.readUpTo ?? '') || newestId <= marked.current) return
    marked.current = newestId
    const undo = (): void => {
      if (marked.current === newestId) marked.current = ''
    }
    void api.intent({ type: 'readMark', conversationId: id, messageId: newestId }).then(
      (result) => {
        if (!result.ok) undo()
      },
      (error: unknown) => {
        if (!(error instanceof ApiFailure)) throw error
        undo()
      },
    )
  })
}

function List({
  list,
  locale,
  seeded,
  before,
  last,
}: {
  list: Message[]
  locale: State['locale']
  seeded: boolean
  before: Set<string>
  last: Message | undefined
}): React.JSX.Element {
  return (
    <View testID="feed" style={styles.feed}>
      {list.map((message, at) => {
        const flags = groupFlags(list, at)
        return (
          <Item
            key={message.id}
            message={message}
            first={flags.first}
            last={flags.last}
            locale={locale}
            fresh={seeded && message === last && !before.has(message.id)}
          />
        )
      })}
    </View>
  )
}

export type FeedMode = 'strip' | 'list' | 'hidden'

function Strip({ count, onOpen }: { count: number; onOpen: () => void }): React.JSX.Element {
  return (
    <Pressable testID="santral-pending" role="button" onPress={onOpen} style={(state) => [styles.strip, hoveredOf(state) && styles.stripHot]}>
      <Txt testID="santral-pending-text" style={styles.stripText}>
        {ui('control.pending', { count })}
      </Txt>
      <Txt style={styles.stripText}>{`${ui('control.show')} ›`}</Txt>
    </Pressable>
  )
}

export function Feed({ mode, onOpen, onEmpty }: { mode: FeedMode; onOpen: () => void; onEmpty: () => void }): React.JSX.Element | null {
  const { state, api, toast } = useSession()
  useStateVersion()
  const control = controlOf(state)
  const id = control?.id
  const [seen] = useState(() => (id === undefined ? '' : (state.readState.get(id)?.readUpTo ?? '')))
  const list = id === undefined ? [] : current(state, id, seen)
  const ids = idsOf(list)
  const [tracked, setTracked] = useState({ ids, before: setOf(ids) })
  if (tracked.ids !== ids) setTracked({ ids, before: setOf(tracked.ids) })
  const loaded = useRef<string | undefined>(undefined)
  const [seeded, setSeeded] = useState(false)
  const load = useCallback(
    (conversationId: string) => {
      if (loaded.current === conversationId) return
      loaded.current = conversationId
      void api
        .messages(conversationId)
        .then((messages) => {
          mergeMessages(state, conversationId, messages)
          const loadedIds = idsOf(current(state, conversationId, seen))
          setTracked({ ids: loadedIds, before: setOf(loadedIds) })
          setSeeded(true)
        })
        .catch((error: unknown) => {
          if (!(error instanceof ApiFailure)) throw error
          toast(ui('app.load_failed'))
        })
    },
    [api, state, toast, seen],
  )
  useEffect(() => {
    if (id !== undefined) load(id)
  }, [id, load])
  useReadMark(id)
  const before = tracked.before
  const last = list.at(-1)
  const empty = control === undefined || list.length === 0
  useEffect(() => {
    if (empty && mode === 'list' && seeded) onEmpty()
  })
  if (empty || mode === 'hidden') return null
  if (mode === 'strip') {
    const waiting = list.filter(needsAction).length
    return waiting === 0 ? null : <Strip count={waiting} onOpen={onOpen} />
  }
  return (
    <View>
      <List list={list} locale={state.locale} seeded={seeded} before={before} last={last} />
      {id === undefined ? null : <ControlReply id={id} />}
    </View>
  )
}

const styles = StyleSheet.create({
  feed: { flexDirection: 'column', width: '100%' },
  strip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    backgroundColor: tokens.color.warnBg,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 13,
  },
  stripHot: { opacity: 0.85 },
  stripText: { fontSize: 14, lineHeight: 18.375, color: tokens.color.warn },
})
