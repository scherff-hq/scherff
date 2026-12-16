import { ui } from '@scherff/client'
import { GlassPill } from '../shell/GlassPill'
import { useUploads } from './context'

export function Uploading(): React.JSX.Element | null {
  const { left } = useUploads()
  if (left === 0) return null
  return <GlassPill testID="uploading" text={ui('upload.sending', { count: left })} />
}
