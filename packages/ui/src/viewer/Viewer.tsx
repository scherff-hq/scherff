import { useCallback, useState } from 'react'
import { data, messageTime, ui } from '@scherff/client'
import { useAppState } from '../session'
import { useFileUrl } from '../ui/useFileUrl'
import { Bar } from './Bar'
import { useViewerKeys } from './keys'
import { Nav } from './Nav'
import { Stage } from './Stage'
import { naturalOf } from './thumbs'
import type { ViewerItem } from './items'
import type { Box, Size } from './zoom'

export interface ViewerProps {
  items: ViewerItem[]
  index: number
  onClose: () => void
  from?: Box | undefined
}

const FALLBACK: Size = { w: 800, h: 600 }

export function Viewer({ items, index, onClose, from }: ViewerProps): React.JSX.Element | null {
  const [at, setAt] = useState(index)
  const [measured, setMeasured] = useState<Record<string, Size>>({})
  const locale = useAppState((state) => state.locale)
  const item = items[at]
  const url = useFileUrl(item?.fileId ?? '', item !== undefined)
  const step = useCallback(
    (by: number) => {
      setAt((current) => Math.min(items.length - 1, Math.max(0, current + by)))
    },
    [items.length],
  )
  useViewerKeys(onClose, step)
  if (item === undefined) return null
  const many = items.length > 1
  return (
    <Stage
      fileId={item.fileId}
      url={url}
      name={item.name}
      natural={measured[item.fileId] ?? naturalOf(item.fileId) ?? FALLBACK}
      from={from}
      onNatural={(size) => {
        setMeasured((all) => ({ ...all, [item.fileId]: size }))
      }}
      onClose={onClose}
    >
      <Bar
        name={item.name}
        sub={data(`${item.sender} · ${messageTime(locale, item.at)}`)}
        count={many ? ui('viewer.count', { n: at + 1, total: items.length }) : undefined}
        fileId={item.fileId}
        onClose={onClose}
      />
      {at > 0 ? (
        <Nav
          side="prev"
          onPress={() => {
            step(-1)
          }}
        />
      ) : null}
      {at < items.length - 1 ? (
        <Nav
          side="next"
          onPress={() => {
            step(1)
          }}
        />
      ) : null}
    </Stage>
  )
}
