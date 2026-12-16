import { FlatList, StyleSheet, View } from 'react-native'
import type { FlatListProps } from 'react-native'
import { useLayout } from '../layout'
import { floating } from '../shell/floating'
import { MessageBubble } from './Message'
import { Cell } from './Cell'
import { Day, PinnedDay } from './Day'
import type { Pin } from './day-pin'
import { FramesContext } from './frames'
import type { Frames } from './frames'
import type { Row } from './rows'

const MAINTAIN = { minIndexForVisible: 1 } as const

interface StreamScroll {
  listRef: React.RefObject<FlatList<Row> | null>
  frames: Frames
  pin: Pin
  onScroll: FlatListProps<Row>['onScroll']
  onLayout: FlatListProps<Row>['onLayout']
  onContentSize: NonNullable<FlatListProps<Row>['onContentSizeChange']>
  onViewable: NonNullable<FlatListProps<Row>['onViewableItemsChanged']>
  onScrollToIndexFailed: NonNullable<FlatListProps<Row>['onScrollToIndexFailed']>
  drag: Pick<FlatListProps<Row>, 'onScrollBeginDrag' | 'onTouchMove' | 'onMomentumScrollBegin' | 'onMomentumScrollEnd'>
}

export interface StreamProps {
  rows: Row[]
  locale: 'en' | 'tr'
  scroll: StreamScroll
  onOlder: () => void
}

const keyOf = (row: Row): string => row.key

export function Stream({ rows, locale, scroll, onOlder }: StreamProps) {
  const { listRef, frames, pin, onScroll, onLayout, onContentSize, onViewable, onScrollToIndexFailed, drag } = scroll
  const wide = useLayout().mode !== 'narrow'
  const renderItem = ({ item }: { item: Row }) => {
    if (item.kind === 'day') return <Day label={item.label} pin={pin} rowKey={item.key} />
    if (item.kind === 'pending')
      return (
        <MessageBubble
          failed={item.item.status === 'failed'}
          first={item.flags.first}
          last={item.flags.last}
          locale={locale}
          message={item.message}
          pendingKey={item.item.key}
          quote={undefined}
        />
      )
    return <MessageBubble fresh={item.fresh} first={item.flags.first} last={item.flags.last} locale={locale} message={item.message} quote={item.quote} />
  }
  return (
    <FramesContext.Provider value={frames}>
      <View style={styles.fill}>
        <FlatList
          CellRendererComponent={Cell}
          contentContainerStyle={wide ? styles.contentWide : styles.content}
          data={rows}
          initialNumToRender={20}
          testID="scroller"
          inverted
          keyExtractor={keyOf}
          keyboardShouldPersistTaps="handled"
          maintainVisibleContentPosition={MAINTAIN}
          maxToRenderPerBatch={12}
          onContentSizeChange={onContentSize}
          onEndReached={onOlder}
          onEndReachedThreshold={1.5}
          onLayout={onLayout}
          onScroll={onScroll}
          onScrollToIndexFailed={onScrollToIndexFailed}
          onViewableItemsChanged={onViewable}
          ref={listRef}
          removeClippedSubviews={false}
          renderItem={renderItem}
          scrollEventThrottle={32}
          style={styles.list}
          windowSize={11}
          {...drag}
        />
        <PinnedDay pin={pin} />
      </View>
    </FramesContext.Provider>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { flex: 1, overscrollBehaviorY: 'none' } as never,
  content: { paddingTop: 12, paddingBottom: 8 },
  contentWide: { paddingTop: 12, paddingBottom: 8, paddingHorizontal: 12, width: '100%', maxWidth: floating.wide.maxWidth, alignSelf: 'center' },
})
