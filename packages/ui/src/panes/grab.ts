import { useEffect } from 'react'
import type { ComponentRef, RefObject } from 'react'
import type { View } from 'react-native'
import { MOVE_TYPE, PANE_TYPE } from './spot'

export function useGrab(ref: RefObject<ComponentRef<typeof View> | null>, id: string, on: boolean): void {
  useEffect(() => {
    const node = ref.current as unknown as HTMLElement | null
    if (!on || node === null || typeof node.addEventListener !== 'function') return undefined
    const start = (event: DragEvent): void => {
      if (event.dataTransfer === null) return
      event.dataTransfer.setData(PANE_TYPE, id)
      event.dataTransfer.setData(MOVE_TYPE, id)
      event.dataTransfer.effectAllowed = 'move'
    }
    node.draggable = true
    node.style.cursor = 'grab'
    node.addEventListener('dragstart', start)
    return () => {
      node.draggable = false
      node.style.cursor = ''
      node.removeEventListener('dragstart', start)
    }
  }, [ref, id, on])
}
