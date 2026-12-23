import type { ReactNode, Ref } from 'react'
import type { ComponentRef } from 'react'
import type { ScrollView, ScrollViewProps, View } from 'react-native'

export type ViewRef = ComponentRef<typeof View>
export type ScrollRef = ComponentRef<typeof ScrollView>
import { tokens } from '../theme/tokens'
import type { ArrangeDeps } from '@scherff/client'
import type { Dragged, Mark } from './drop'
import type { Point } from './press'

export interface GripItem {
  kind: 'conversation' | 'folder' | 'root'
  id: string
}

export interface GripState {
  hover: boolean
  hoverable: boolean
  mark: Mark | 'dragging' | undefined
}

export interface GripProps {
  onWarm?: () => void
  item: GripItem
  testID?: string
  title?: string
  onTap?: (beside: boolean) => void
  onMenu?: (at: Point) => void
  children: (state: GripState) => ReactNode
}

export interface DragProviderProps {
  deps: ArrangeDeps
  isClosed: (folderId: string) => boolean
  open: (folderId: string) => void
  children: ReactNode
}

export interface DragInfo {
  active: boolean
  held: Dragged | undefined
}

export function draggedOf(item: GripItem): Dragged | undefined {
  return item.kind === 'root' ? undefined : { type: item.kind, id: item.id }
}

export function markStyle(mark: GripState['mark']): Record<string, unknown> {
  if (mark === 'dragging') return { opacity: 0.4 }
  if (mark === 'drop') return { outlineStyle: 'dashed', outlineWidth: 2, outlineColor: tokens.color.accent, outlineOffset: -2 }
  if (mark === 'before') return { boxShadow: `0 -2px 0 ${tokens.color.accent}` }
  return {}
}

export interface ScrollBinding {
  props: ScrollViewProps
  scrollRef?: Ref<ScrollRef>
  contentRef?: Ref<ViewRef>
}
