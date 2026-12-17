import { playableMedia } from '@scherff/sdk/browser'
import { RASTER } from '../viewer/items'

export type FileKind = 'image' | 'video' | 'audio' | 'other'

export function kindOf(mime: string): FileKind {
  if (RASTER.has(mime)) return 'image'
  return playableMedia(mime) ?? 'other'
}
