import { useCallback, useEffect, useState } from 'react'
import { ui } from '@scherff/client'
import { useHost } from '../host'
import { Spinner } from '../shell/Loader'
import { forgetFileUrl, useFileUrl } from '../ui/useFileUrl'
import { usePosterUrl } from '../ui/usePosterUrl'
import type { FileKind } from './kind'
import { usePlayer } from './usePlayer'
import type { BarState } from './usePlayer'

export function canInline(kind: FileKind): boolean {
  return kind === 'video' || kind === 'audio'
}

export interface InlineProps {
  kind: FileKind
  fileId: string
  name: string
}

const MEDIA_WIDTH = 280
const PREVIEW_BLUR = 'blur(16px)'
const BAR_HEIGHT = 32
const ICON_PATHS = {
  play: 'M8 5v14l11-7z',
  pause: 'M6 5h4v14H6zM14 5h4v14h-4z',
  volume: 'M3 9v6h4l5 4V5L7 9zM16 8a5 5 0 0 1 0 8',
  muted: 'M3 9v6h4l5 4V5L7 9zM16 9l5 6M21 9l-5 6',
  fullscreen: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
}

function BarIcon({ name }: { name: keyof typeof ICON_PATHS }): React.JSX.Element {
  const filled = name === 'play' || name === 'pause'
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill={filled ? '#fff' : 'none'} stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={ICON_PATHS[name]} />
    </svg>
  )
}

function BarButton({ label, icon, onClick }: { label: string; icon: keyof typeof ICON_PATHS; onClick: () => void }): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation()
        onClick()
      }}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 28,
        height: BAR_HEIGHT,
        padding: 0,
        border: 'none',
        background: 'none',
        cursor: 'pointer',
      }}
    >
      <BarIcon name={icon} />
    </button>
  )
}

function useOpened(fileId: string): [boolean, () => void] {
  const { storage } = useHost()
  const key = `video.opened.${fileId}`
  const [opened, setOpened] = useState(false)
  useEffect(() => {
    let live = true
    void storage.get(key).then((found) => {
      if (live && found === '1') setOpened(true)
    })
    return () => {
      live = false
    }
  }, [storage, key])
  return [
    opened,
    () => {
      if (opened) return
      setOpened(true)
      void storage.set(key, '1')
    },
  ]
}

function PlayerBar({ visible, ...player }: BarState & { visible: boolean }): React.JSX.Element {
  const { paused, muted, fraction } = player
  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        height: BAR_HEIGHT,
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        padding: '0 4px',
        background: 'linear-gradient(transparent, rgba(0, 0, 0, 0.7))',
        opacity: visible || paused ? 1 : 0,
        transition: 'opacity 150ms',
      }}
    >
      <BarButton label={ui(paused ? 'files.play' : 'files.pause')} icon={paused ? 'play' : 'pause'} onClick={player.toggle} />
      <div
        role="slider"
        aria-label={ui('files.seek')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(fraction * 100)}
        tabIndex={0}
        onClick={(event) => {
          event.stopPropagation()
          player.seek(event)
        }}
        onKeyDown={(event) => {
          event.stopPropagation()
          player.seekKey(event)
        }}
        style={{ flex: 1, height: BAR_HEIGHT, display: 'flex', alignItems: 'center', cursor: 'pointer' }}
      >
        <div style={{ position: 'relative', width: '100%', height: 3, borderRadius: 2, background: 'rgba(255, 255, 255, 0.3)' }}>
          <div style={{ width: `${String(fraction * 100)}%`, height: '100%', borderRadius: 2, background: '#fff' }} />
        </div>
      </div>
      <BarButton label={ui(muted ? 'files.unmute' : 'files.mute')} icon={muted ? 'muted' : 'volume'} onClick={player.toggleMute} />
      {player.toggleFullscreen === undefined ? null : <BarButton label={ui('files.fullscreen')} icon="fullscreen" onClick={player.toggleFullscreen} />}
    </div>
  )
}

function PlayOverlay({ onPress }: { onPress: () => void }): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={ui('files.play')}
      onClick={onPress}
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
  )
}

function LoadingRing(): React.JSX.Element {
  return (
    <div
      role="status"
      aria-label={ui('app.loading')}
      style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}
    >
      <Spinner size={28} color="#fff" />
    </div>
  )
}

function FailureText(): React.JSX.Element {
  return (
    <div
      role="alert"
      style={{
        position: 'absolute',
        left: 8,
        right: 8,
        bottom: 6,
        color: '#fff',
        fontSize: 12,
        textAlign: 'center',
        textShadow: '0 1px 2px #000',
        pointerEvents: 'none',
      }}
    >
      {ui('files.failed')}
    </div>
  )
}

function useStart(fileId: string, reset: () => void): { started: boolean; failed: boolean; url: string | undefined; press: () => void; onError: () => void } {
  const host = useHost()
  const [started, setStarted] = useState(false)
  const [failed, setFailed] = useState(false)
  const fail = useCallback(() => {
    setStarted(false)
    setFailed(true)
  }, [])
  const url = useFileUrl(fileId, started, fail)
  return {
    started,
    failed,
    url,
    press: () => {
      setFailed(false)
      setStarted(true)
    },
    onError: () => {
      if (!started) return
      forgetFileUrl(host, fileId)
      reset()
      fail()
    },
  }
}

function boxStyle(full: boolean): React.CSSProperties {
  return {
    position: 'relative',
    ...(full ? { width: '100%', height: '100%', borderRadius: 0 } : { width: MEDIA_WIDTH, borderRadius: 8 }),
    overflow: 'hidden',
    background: '#000',
  }
}

function videoStyle(full: boolean, sharp: boolean): React.CSSProperties {
  return {
    display: 'block',
    width: '100%',
    ...(full ? { height: '100%', objectFit: 'contain' } : { minHeight: 100 }),
    ...(sharp ? {} : { filter: PREVIEW_BLUR, transform: 'scale(1.1)' }),
  }
}

function InlineVideo({ fileId, name }: { fileId: string; name: string }): React.JSX.Element {
  const [opened, markOpened] = useOpened(fileId)
  const { wrapper, video, bar, events, full, ready, reset } = usePlayer(markOpened)
  const [hover, setHover] = useState(false)
  const { started, failed, url, press, onError } = useStart(fileId, reset)
  const poster = usePosterUrl(fileId)
  const sharp = started || opened
  return (
    <div
      ref={wrapper}
      onMouseEnter={() => {
        setHover(true)
      }}
      onMouseLeave={() => {
        setHover(false)
      }}
      style={boxStyle(full)}
    >
      <video
        ref={video}
        aria-label={name}
        autoPlay
        playsInline
        preload="none"
        {...(poster === undefined ? {} : { poster })}
        {...(url === undefined ? {} : { src: url })}
        {...events}
        onError={onError}
        onClick={started && ready ? bar.toggle : undefined}
        style={videoStyle(full, sharp)}
      >
        <track kind="captions" />
      </video>
      {started && !ready ? <LoadingRing /> : null}
      {started && ready ? <PlayerBar {...bar} visible={hover} /> : null}
      {failed && !started ? <FailureText /> : null}
      {started ? null : <PlayOverlay onPress={press} />}
    </div>
  )
}

function InlineAudio({ fileId, name }: { fileId: string; name: string }): React.JSX.Element | null {
  const url = useFileUrl(fileId)
  if (url === undefined) return null
  return (
    <audio aria-label={name} controls preload="metadata" src={url} style={{ width: MEDIA_WIDTH }}>
      <track kind="captions" />
    </audio>
  )
}

export function InlineMedia({ kind, fileId, name }: InlineProps): React.JSX.Element {
  if (kind === 'video') return <InlineVideo fileId={fileId} name={name} />
  return <InlineAudio fileId={fileId} name={name} />
}
