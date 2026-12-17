import type { FileKind } from './kind'

export function canInline(kind: FileKind): boolean {
  return kind === 'video' || kind === 'audio'
}

export interface InlineProps {
  kind: FileKind
  url: string | undefined
  name: string
}

export function InlineMedia({ kind, url, name }: InlineProps): React.JSX.Element | null {
  if (url === undefined) return null
  if (kind === 'video') {
    return (
      <video aria-label={name} controls playsInline preload="metadata" src={url} style={{ width: 280, borderRadius: 8, background: '#000' }}>
        <track kind="captions" />
      </video>
    )
  }
  return (
    <audio aria-label={name} controls preload="metadata" src={url} style={{ width: 280 }}>
      <track kind="captions" />
    </audio>
  )
}
