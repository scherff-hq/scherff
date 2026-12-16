import { useEffect } from 'react'
import { ui } from '@scherff/client'
import { Separator } from '../shell/Resizer'
import type { Dock } from './dock'

export function TerminalDivider({ dock }: { dock: Dock }): React.JSX.Element {
  const { end } = dock
  useEffect(() => end, [end])
  return (
    <Separator
      testID="term-divider"
      title={ui('term.resize')}
      side="left"
      resizing={dock.resizing}
      onBegin={dock.begin}
      onMove={dock.move}
      onEnd={end}
      onReset={dock.reset}
    />
  )
}
