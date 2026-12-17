import { useRef, useState } from 'react'
import { ui } from '@scherff/client'
import type { FileKind } from './kind'

export function canInline(kind: FileKind): boolean {
  return kind === 'video' || kind === 'audio'
}

export interface InlineProps {
  kind: FileKind
  url: string | undefined
  name: string
}

const MEDIA_WIDTH = 280
const PREVIEW_BLUR = 'blur(16px)'

function InlineVideo({ url, name }: { url: string; name: string }): React.JSX.Element {
  const video = useRef<HTMLVideoElement>(null)
  const [started, setStarted] = useState(false)
  return (
    <div style={{ position: 'relative', width: MEDIA_WIDTH, borderRadius: 8, overflow: 'hidden', background: '#000' }}>
      <video
        ref={video}
        aria-label={name}
        controls={started}
        playsInline
        preload="metadata"
        src={url}
        style={{ display: 'block', width: '100%', ...(started ? {} : { filter: PREVIEW_BLUR, transform: 'scale(1.1)' }) }}
      >
        <track kind="captions" />
      </video>
      {started ? null : (
        <button
          type="button"
          aria-label={ui('files.play')}
          onClick={() => {
            setStarted(true)
            void video.current?.play().catch(() => undefined)
          }}
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: 'none',
            background: 'rgba(0, 0, 0, 0.25)',
            color: '#fff',
            fontSize: 40,
            cursor: 'pointer',
          }}
        >
          ▶
        </button>
      )}
    </div>
  )
}

export function InlineMedia({ kind, url, name }: InlineProps): React.JSX.Element | null {
  if (url === undefined) return null
  if (kind === 'video') return <InlineVideo url={url} name={name} />
  return (
    <audio aria-label={name} controls preload="metadata" src={url} style={{ width: MEDIA_WIDTH }}>
      <track kind="captions" />
    </audio>
  )
}
