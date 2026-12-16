import { StyleSheet, View } from 'react-native'
import type { DimensionValue, StyleProp, ViewStyle } from 'react-native'
import { useLayout } from '../layout'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'
import { Shimmer } from '../ui/Shimmer'

const LIST_ROWS = 8
const BUBBLE_SIDES = ['in', 'out', 'in', 'in', 'out'] as const
const BUBBLE_WIDTHS = ['62%', '42%', '80%', '52%', '32%'] as const
const DASH_SECTIONS = 3
const DASH_BARS = 2
const CHOICES = 3

export function Sk({ style, testID }: { style?: StyleProp<ViewStyle>; testID?: string }): React.JSX.Element {
  return (
    <View testID={testID} style={[styles.sk, style]}>
      <Shimmer />
    </View>
  )
}

function Busy({ testID, instant = false, children }: { testID: string; instant?: boolean; children: React.ReactNode }): React.JSX.Element {
  if (instant) {
    return (
      <View testID={testID} aria-busy>
        {children}
      </View>
    )
  }
  return (
    <Animate name="loaderReveal" testID={testID} aria-busy>
      {children}
    </Animate>
  )
}

function lineWidth(row: number, line: 'a' | 'b'): DimensionValue {
  if (line === 'a') return row % 3 === 1 ? '40%' : '55%'
  return row % 3 === 2 ? '62%' : '80%'
}

function ListRow({ at }: { at: number }): React.JSX.Element {
  const narrow = useLayout().mode === 'narrow'
  return (
    <View testID="skeleton-row" style={[styles.row, narrow && styles.rowNarrow]}>
      <Sk testID="skeleton-avatar" style={styles.avatar} />
      <View style={styles.mid}>
        <Sk testID="skeleton-line" style={[styles.lineA, { width: lineWidth(at, 'a') }]} />
        <Sk testID="skeleton-line" style={[styles.lineB, { width: lineWidth(at, 'b') }]} />
      </View>
    </View>
  )
}

export function SearchSkeleton(): React.JSX.Element {
  return <Sk testID="skeleton-search" style={styles.search} />
}

export function ListSkeleton(): React.JSX.Element {
  return (
    <Busy testID="list-skeleton">
      {Array.from({ length: LIST_ROWS }, (_, at) => (
        <ListRow key={at} at={at} />
      ))}
    </Busy>
  )
}

export function BubbleSkeleton({ instant = false }: { instant?: boolean }): React.JSX.Element {
  return (
    <Busy testID="bubble-skeleton" instant={instant}>
      <View style={styles.bubbles}>
        {BUBBLE_SIDES.map((side, at) => (
          <View key={at} testID={`skeleton-${side}`} style={[styles.msg, side === 'out' ? styles.out : styles.in, { width: BUBBLE_WIDTHS[at] }]}>
            <Sk testID="skeleton-bubble" style={[styles.bubble, side === 'out' && styles.bubbleOut, { width: '100%', height: at === 2 ? 64 : 40 }]} />
          </View>
        ))}
      </View>
    </Busy>
  )
}

function BarRow(): React.JSX.Element {
  return (
    <View style={styles.barRow}>
      <View style={styles.nameCell}>
        <Sk testID="skeleton-name" style={styles.name} />
      </View>
      <Sk testID="skeleton-bar" style={styles.bar} />
      <View style={styles.pctCell}>
        <Sk testID="skeleton-pct" style={styles.pct} />
      </View>
    </View>
  )
}

export function DashboardSkeleton(): React.JSX.Element {
  return (
    <Busy testID="dashboard-skeleton">
      <View style={styles.dash}>
        {Array.from({ length: DASH_SECTIONS }, (_, at) => (
          <View key={at} testID="skeleton-section">
            <Sk testID="skeleton-title" style={styles.title} />
            {Array.from({ length: DASH_BARS }, (_, bar) => (
              <BarRow key={bar} />
            ))}
          </View>
        ))}
      </View>
    </Busy>
  )
}

export function ChoiceSkeleton(): React.JSX.Element {
  return (
    <Busy testID="choice-skeleton">
      <View style={styles.choices}>
        {Array.from({ length: CHOICES }, (_, at) => (
          <View key={at} testID="skeleton-choice-row">
            <Sk testID="skeleton-choice" style={[styles.choice, at === 1 && { width: '45%' }]} />
          </View>
        ))}
      </View>
    </Busy>
  )
}

const styles = StyleSheet.create({
  sk: { position: 'relative', overflow: 'hidden', backgroundColor: tokens.color.field, borderRadius: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 8, padding: 8, borderRadius: 16, pointerEvents: 'none' },
  rowNarrow: { paddingVertical: 9 },
  avatar: { width: 48, height: 48, borderRadius: 24, flexGrow: 0, flexShrink: 0 },
  mid: { flex: 1, minWidth: 0, justifyContent: 'center', gap: 8 },
  lineA: { height: 13 },
  lineB: { height: 11 },
  search: { flex: 1, height: 36, borderRadius: 18 },
  bubbles: { flexDirection: 'column' },
  msg: { marginTop: 8, maxWidth: '85%' },
  in: { alignSelf: 'flex-start' },
  out: { alignSelf: 'flex-end' },
  bubble: { padding: 0, borderRadius: 12, maxWidth: '100%' },
  bubbleOut: { backgroundColor: tokens.color.accentBg },
  dash: { flexDirection: 'column', gap: 12 },
  title: { width: 90, height: 13, marginBottom: 12 },
  barRow: { flexDirection: 'row', alignItems: 'center', columnGap: 10, paddingTop: 8, paddingBottom: 6, paddingLeft: 16 },
  nameCell: { width: 112 },
  name: { width: 70, height: 13 },
  bar: { flex: 1, height: 8, borderRadius: 4 },
  pctCell: { width: 44, alignItems: 'flex-end' },
  pct: { width: 30, height: 13 },
  choices: { flexDirection: 'column', gap: 6, paddingVertical: 8, paddingHorizontal: 12 },
  choice: { width: '60%', height: 32, borderRadius: 16 },
})
