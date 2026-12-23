import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { closePane, ui } from '@scherff/client'
import { useLayout } from '../layout'
import { useSession } from '../session'
import { BubbleSkeleton } from '../shell/Skeleton'
import { Spinner } from '../shell/Loader'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'
import { sidePadding } from '../ui/edges'
import { useSafeInsets } from '../ui/safe'
import { DownButton } from './DownButton'
import { Head } from './Head'
import { ChatHooksContext, noHooks } from './hooks'
import type { ChatHooks } from './hooks'
import { useChatData } from './Reader'
import { useChatScroll } from './Scroll'
import { Stream } from './Stream'
import './warm'

export interface ChatViewProps {
  tag: string
  hooks?: Partial<ChatHooks>
  actions?: ReactNode
  icons?: ReactNode
  footer?: ReactNode
  pills?: ReactNode
}

function useMergedHooks(hooks: Partial<ChatHooks> | undefined, jumpTo: (id: string) => void): ChatHooks {
  const [flashed, setFlashed] = useState<string | undefined>(undefined)
  return useMemo<ChatHooks>(
    () => ({
      ...noHooks,
      ...hooks,
      flashed,
      jump: (id) => {
        jumpTo(id)
        setFlashed(id)
        setTimeout(() => {
          setFlashed(undefined)
        }, 1300)
      },
    }),
    [hooks, flashed, jumpTo],
  )
}

function Reveal({ shown, children }: { shown: boolean; children: ReactNode }) {
  const [covering, setCovering] = useState(!shown)
  if (!shown && !covering) setCovering(true)
  useEffect(() => {
    if (!shown || !covering) return undefined
    const timer = setTimeout(() => {
      setCovering(false)
    }, motion.revealMs)
    return () => {
      clearTimeout(timer)
    }
  }, [shown, covering])
  return (
    <View testID="stream-frame" style={styles.stream}>
      <View testID="stream-content" style={[styles.stream, shown ? undefined : styles.hidden]}>
        {children}
      </View>
      {covering ? (
        <Animate name="chatCoverOut" still={!shown} testID="stream-cover" style={styles.cover}>
          <BubbleSkeleton instant />
        </Animate>
      ) : null}
    </View>
  )
}

export function ChatView({ tag, hooks, actions, icons, footer, pills }: ChatViewProps): React.JSX.Element {
  const { state } = useSession()
  const narrow = useLayout().mode === 'narrow'
  const safe = useSafeInsets()
  const onFailed = useCallback(() => {
    closePane(state, tag)
  }, [state, tag])
  const data = useChatData(tag, onFailed)
  const control = state.conversations.get(tag)?.kind === 'control'
  const scroll = useChatScroll({
    id: tag,
    loaded: data.loaded,
    epoch: data.epoch,
    rows: data.rows,
    messages: data.messages,
    pendingKeys: data.pendingKeys,
    retryOlder: data.retryOlder,
  })
  const merged = useMergedHooks(hooks, scroll.jump)
  return (
    <ChatHooksContext.Provider value={merged}>
      <View testID="chat-view" style={styles.view}>
        <View testID="pane" style={styles.pane}>
          <Head id={tag} actions={actions} icons={icons} />
          <View testID="pane-stream" style={[styles.stream, narrow ? sidePadding(safe) : undefined]}>
            <Reveal shown={(data.ready || control) && scroll.settled}>
              {data.ready || control ? <Stream locale={data.locale} onOlder={data.loadOlder} rows={data.rows} scroll={scroll.list} /> : null}
            </Reveal>
            <View testID="pills" style={styles.pills}>
              {data.loadingOlder ? (
                <View testID="older" role="status" aria-label={ui('app.loading')} style={[styles.pill, styles.older]}>
                  <Spinner color={tokens.color.glassText} />
                </View>
              ) : null}
              {pills}
            </View>
            {scroll.away ? <DownButton count={scroll.down} onPress={scroll.goDown} right={narrow ? 10 + safe.right : 16} /> : null}
          </View>
        </View>
        {footer}
      </View>
    </ChatHooksContext.Provider>
  )
}

const styles = StyleSheet.create({
  view: { flex: 1, minHeight: 0, flexDirection: 'column' },
  pane: { flex: 1, minHeight: 0, flexDirection: 'column' },
  stream: { flex: 1, minHeight: 0 },
  hidden: { opacity: 0 },
  cover: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, pointerEvents: 'none' },
  pills: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center', gap: 6, zIndex: 3, pointerEvents: 'none' },
  older: { marginTop: 8 },
  pill: { padding: 7, borderRadius: 16, backgroundColor: tokens.color.glass },
})
