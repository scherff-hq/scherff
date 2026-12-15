import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ChatHooks } from '../chat/hooks'
import { useSession } from '../session'
import { itemsOf } from './items'
import type { ViewerItem } from './items'
import { Viewer } from './Viewer'
import type { Box } from './zoom'

interface Opened {
  items: ViewerItem[]
  index: number
  from: Box | undefined
}

export interface Viewing {
  hooks: Pick<ChatHooks, 'openImage'>
  layer: ReactNode
  blocked: () => boolean
}

export function useViewing(tag: string): Viewing {
  const { state } = useSession()
  const [opened, setOpened] = useState<Opened | undefined>(undefined)
  const live = useRef(false)
  useLayoutEffect(() => {
    live.current = opened !== undefined
  }, [opened])
  const openImage = useCallback<ChatHooks['openImage']>(
    (_message, block, from) => {
      const items = itemsOf(state, tag)
      const index = items.findIndex((item) => item.fileId === block.fileId)
      if (index >= 0) setOpened({ items, index, from })
    },
    [state, tag],
  )
  const close = useCallback(() => {
    setOpened(undefined)
  }, [])
  const blocked = useCallback(() => live.current, [])
  const hooks = useMemo(() => ({ openImage }), [openImage])
  const layer = opened === undefined ? null : <Viewer items={opened.items} index={opened.index} from={opened.from} onClose={close} />
  return { hooks, layer, blocked }
}
