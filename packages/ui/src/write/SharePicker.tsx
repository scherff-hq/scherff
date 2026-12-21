import { useEffect, useMemo, useState } from 'react'
import { FlatList, Modal, Pressable, StyleSheet, TextInput, View } from 'react-native'
import { avatarClass, initials, isLive, select, shareTargets, titleOf, ui } from '@scherff/client'
import type { State } from '@scherff/client'
import type { Conversation } from '@scherff/sdk/browser'
import { KeyboardFrame } from '../chat/KeyboardFrame'
import type { SharedContent, Shares } from '../host'
import { Avatar } from '../list/Avatar'
import { useDeferredStateVersion } from '../list/useVersion'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { useSafeInsets } from '../ui/safe'
import { Txt } from '../ui/Txt'
import { giveShare } from './shared'

function useShared(shares: Shares): [SharedContent | undefined, () => void] {
  const { toast } = useSession()
  const [content, setContent] = useState<SharedContent | undefined>(undefined)
  useEffect(() => {
    let live = true
    const check = (): void => {
      shares.take().then(
        (found) => {
          if (live && found !== undefined) setContent(found)
        },
        () => {
          if (live) toast(ui('attach.failed'))
        },
      )
    }
    check()
    const stop = shares.watch(check)
    return () => {
      live = false
      stop()
    }
  }, [shares, toast])
  return [
    content,
    () => {
      setContent(undefined)
    },
  ]
}

function Target({ state, conversation, onPress }: { state: State; conversation: Conversation; onPress: () => void }): React.JSX.Element {
  const title = titleOf(conversation)
  const closed = conversation.status === 'closed'
  return (
    <Pressable testID="share-target" role="button" accessibilityLabel={title} onPress={onPress} style={styles.row}>
      <Avatar
        avatar={avatarClass(conversation.id)}
        initials={initials(title, state.locale)}
        size={48}
        closed={closed}
        dot={isLive(state, conversation.id)}
        dotBorder={tokens.color.panel}
      />
      <Txt numberOfLines={1} style={[styles.name, closed && { color: tokens.color.dim }]}>
        {title}
      </Txt>
    </Pressable>
  )
}

function Picker({ content, onClose }: { content: SharedContent; onClose: () => void }): React.JSX.Element {
  const { state } = useSession()
  const insets = useSafeInsets()
  const version = useDeferredStateVersion()
  const [query, setQuery] = useState('')
  const found = useMemo(() => ({ version, list: shareTargets(state, query) }), [state, query, version])
  return (
    <Modal statusBarTranslucent navigationBarTranslucent animationType="slide" onRequestClose={onClose}>
      <KeyboardFrame>
        <View
          testID="share-picker"
          style={[styles.page, { paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }]}
        >
          <View style={styles.head}>
            <Pressable testID="share-close" role="button" accessibilityLabel={ui('upload.cancel')} onPress={onClose} style={styles.close}>
              <Icon color={tokens.color.text} name="close" size={22} width={1.7} />
            </Pressable>
            <Txt style={styles.title}>{ui('share.title')}</Txt>
          </View>
          <TextInput
            testID="share-search"
            inputMode="search"
            autoCorrect={false}
            value={query}
            onChangeText={setQuery}
            placeholder={ui('list.search')}
            placeholderTextColor={tokens.color.dim}
            accessibilityLabel={ui('list.search')}
            style={styles.search}
          />
          <FlatList
            data={found.list}
            extraData={found}
            keyExtractor={(conversation) => conversation.id}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={<Txt style={styles.none}>{ui('list.no_results')}</Txt>}
            renderItem={({ item }) => (
              <Target
                state={state}
                conversation={item}
                onPress={() => {
                  onClose()
                  giveShare(state, item.id, content)
                  select(state, item.id)
                }}
              />
            )}
            style={styles.list}
          />
        </View>
      </KeyboardFrame>
    </Modal>
  )
}

function Receiver({ shares }: { shares: Shares }): React.JSX.Element | null {
  const [content, clear] = useShared(shares)
  return content === undefined ? null : <Picker content={content} onClose={clear} />
}

export function SharePicker(): React.JSX.Element | null {
  const { host } = useSession()
  return host.shares === undefined ? null : <Receiver shares={host.shares} />
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: tokens.color.panel },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, minHeight: 56 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, minWidth: 0, fontSize: 19, lineHeight: 25, fontWeight: '600' },
  search: {
    minHeight: 42,
    marginHorizontal: 12,
    marginBottom: 8,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 21,
    borderWidth: 0,
    backgroundColor: tokens.color.search,
    color: tokens.color.text,
    fontFamily: tokens.font.family,
    fontSize: tokens.font.size,
  },
  list: { flex: 1, minHeight: 0 },
  none: { paddingVertical: 30, paddingHorizontal: 16, textAlign: 'center', color: tokens.color.dim, fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingHorizontal: 16, minHeight: 64 },
  name: { flex: 1, minWidth: 0, fontWeight: '500', lineHeight: 21 },
})
