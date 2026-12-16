import { useState } from 'react'
import type { ReactNode } from 'react'
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native'
import type { StyleProp, ViewStyle } from 'react-native'
import { tokens } from '../theme/tokens'
import { useBubble } from './bubble-context'
import { text } from './text-styles'

function Sideways({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={Platform.OS === 'web'} style={[styles.scroll, style]}>
      {children}
    </ScrollView>
  )
}

export function Pre({ children, accent = false, inset = 0 }: { children: string; accent?: boolean; inset?: number }) {
  const { own } = useBubble()
  const bar = accent ? { borderLeftWidth: 3, borderLeftColor: own ? tokens.color.quoteBarOut : tokens.color.accentL } : null
  return (
    <View style={[styles.pre, bar, inset === 0 ? null : { paddingRight: inset }]}>
      <Sideways>
        <Text selectable style={[text.mono, own && { color: tokens.color.onSel }]}>
          {children}
        </Text>
      </Sideways>
    </View>
  )
}

interface TableProps {
  header: ReactNode[]
  rows: ReactNode[][]
  align: ('left' | 'right' | 'center' | null)[]
}

type Sizes = Record<string, number>

function sized(old: Sizes, key: string, value: number): Sizes {
  return old[key] === value ? old : { ...old, [key]: value }
}

function largest(sizes: Sizes, keys: string[]): number | undefined {
  const known = keys.map((key) => sizes[key])
  return known.every((value) => value !== undefined) ? Math.max(...known) : undefined
}

const keyOf = (row: number, column: number): string => `${String(row)}-${String(column)}`

function stretch(widths: number[], room: number): number[] {
  const total = widths.reduce((sum, width) => sum + width, 0)
  if (total <= 0 || total >= room) return widths
  return widths.map((width) => width + ((room - total) * width) / total)
}

export function Table({ header, rows, align }: TableProps) {
  const [heights, setHeights] = useState<Sizes>({})
  const [natural, setNatural] = useState<Sizes>({})
  const [room, setRoom] = useState(0)
  const lines = [header, ...rows]
  const widest = header.map((_, column) =>
    largest(
      natural,
      lines.map((_line, row) => keyOf(row, column)),
    ),
  )
  const widths = widest.every((width) => width !== undefined) ? stretch(widest, room - 2) : undefined
  return (
    <View
      onLayout={(event) => {
        setRoom(event.nativeEvent.layout.width)
      }}
      style={styles.table}
    >
      <Sideways>
        <View>
          {lines.map((line, row) => (
            <View key={row} style={styles.row}>
              {header.map((_, column) => (
                <Cell
                  align={align[column]}
                  head={row === 0}
                  height={largest(
                    heights,
                    header.map((_cell, at) => keyOf(row, at)),
                  )}
                  key={column}
                  last={row === lines.length - 1}
                  onHeight={(height) => {
                    setHeights((old) => sized(old, keyOf(row, column), height))
                  }}
                  onWidth={(width) => {
                    setNatural((old) => sized(old, keyOf(row, column), width))
                  }}
                  right={column < header.length - 1}
                  testID={`cell-${keyOf(row, column)}`}
                  width={widths?.[column]}
                >
                  {line[column]}
                </Cell>
              ))}
            </View>
          ))}
        </View>
      </Sideways>
    </View>
  )
}

interface CellProps {
  children: ReactNode
  align: 'left' | 'right' | 'center' | null | undefined
  head: boolean
  last: boolean
  right: boolean
  height: number | undefined
  width: number | undefined
  testID: string
  onHeight: (height: number) => void
  onWidth: (width: number) => void
}

const CELL_PADDING = 20
const CELL_PADDING_Y = 8
const ROUNDING = 1

function Cell({ children, align, head, last, right, height, width, testID, onHeight, onWidth }: CellProps) {
  const { own } = useBubble()
  return (
    <View
      style={[
        styles.cell,
        head && styles.head,
        !last && styles.line,
        right && styles.divider,
        height === undefined ? null : { minHeight: height },
        width === undefined ? null : { width },
      ]}
      testID={testID}
    >
      <View
        testID={`${testID}-natural`}
        onLayout={(event) => {
          const { layout } = event.nativeEvent
          if (width === undefined) onWidth(Math.ceil(layout.width) + ROUNDING + CELL_PADDING + (right ? 1 : 0))
          else onHeight(layout.height + CELL_PADDING_Y + (last ? 0 : 1))
        }}
        style={width === undefined ? styles.natural : { width: width - CELL_PADDING - (right ? 1 : 0) }}
      >
        <Text selectable style={[text.body, head && text.bold, { textAlign: align ?? 'left' }, own && { color: tokens.color.onSel }]}>
          {children}
        </Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  pre: { marginVertical: 0, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 6, backgroundColor: tokens.color.codeBlock },
  table: { borderWidth: 1, borderColor: tokens.color.rule, borderRadius: 8, overflow: 'hidden' },
  row: { flexDirection: 'row' },
  natural: { alignSelf: 'flex-start' },
  cell: { paddingVertical: 4, paddingHorizontal: 10 },
  head: { backgroundColor: tokens.color.th },
  line: { borderBottomWidth: 1, borderBottomColor: tokens.color.ruleSoft },
  divider: { borderRightWidth: 1, borderRightColor: tokens.color.ruleSoft },
})
