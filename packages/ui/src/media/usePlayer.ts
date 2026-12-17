import { useEffect, useRef, useState } from 'react'

type FullscreenMode = 'element' | 'video'

interface WebkitVideo extends HTMLVideoElement {
  webkitEnterFullscreen: () => void
}

function fullscreenMode(): FullscreenMode | undefined {
  const probe = document.createElement('video')
  if ('requestFullscreen' in probe && document.fullscreenEnabled) return 'element'
  if ('webkitEnterFullscreen' in probe) return 'video'
  return undefined
}

function attempt(run: () => unknown): void {
  try {
    void Promise.resolve(run()).catch(() => undefined)
  } catch {
    return
  }
}

function useFullscreen(
  wrapper: React.RefObject<HTMLDivElement | null>,
  video: React.RefObject<HTMLVideoElement | null>,
): { full: boolean; mode: FullscreenMode | undefined; toggle: () => void } {
  const [full, setFull] = useState(false)
  const mode = fullscreenMode()
  useEffect(() => {
    const sync = (): void => {
      setFull(document.fullscreenElement === wrapper.current)
    }
    document.addEventListener('fullscreenchange', sync)
    return () => {
      document.removeEventListener('fullscreenchange', sync)
    }
  }, [wrapper])
  const toggle = (): void => {
    if (mode === 'video') attempt(() => (video.current as WebkitVideo | null)?.webkitEnterFullscreen())
    else if (document.fullscreenElement === wrapper.current) attempt(() => document.exitFullscreen())
    else attempt(() => wrapper.current?.requestFullscreen())
  }
  return { full, mode, toggle }
}

export interface BarState {
  paused: boolean
  muted: boolean
  fraction: number
  toggle: () => void
  toggleMute: () => void
  toggleFullscreen: (() => void) | undefined
  seek: (event: React.MouseEvent<HTMLDivElement>) => void
  seekKey: (event: React.KeyboardEvent<HTMLDivElement>) => void
}

export interface Player {
  wrapper: React.RefObject<HTMLDivElement | null>
  video: React.RefObject<HTMLVideoElement | null>
  bar: BarState
  reset: () => void
  full: boolean
  ready: boolean
  events: Pick<React.VideoHTMLAttributes<HTMLVideoElement>, 'onPlay' | 'onPause' | 'onVolumeChange' | 'onTimeUpdate' | 'onCanPlay'>
}

const SEEK_STEP = 5

function seekTarget(key: string, element: HTMLVideoElement | null): number | undefined {
  if (element === null || !Number.isFinite(element.duration)) return undefined
  if (key === 'ArrowLeft') return Math.max(0, element.currentTime - SEEK_STEP)
  if (key === 'ArrowRight') return Math.min(element.duration, element.currentTime + SEEK_STEP)
  if (key === 'Home') return 0
  if (key === 'End') return element.duration
  return undefined
}

function toggleOn(element: HTMLVideoElement | null): void {
  if (element === null) return
  if (element.paused) void element.play().catch(() => undefined)
  else element.pause()
}

function seekKeyOn(element: HTMLVideoElement | null, event: React.KeyboardEvent<HTMLDivElement>): void {
  const target = seekTarget(event.key, element)
  if (target === undefined) return
  event.preventDefault()
  if (element !== null) element.currentTime = target
}

function seekOn(element: HTMLVideoElement | null, event: React.MouseEvent<HTMLDivElement>): void {
  if (element === null || !Number.isFinite(element.duration)) return
  const box = event.currentTarget.getBoundingClientRect()
  element.currentTime = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * element.duration
}

export function usePlayer(onReady: () => void): Player {
  const wrapper = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [paused, setPaused] = useState(true)
  const [muted, setMuted] = useState(false)
  const [fraction, setFraction] = useState(0)
  const [ready, setReady] = useState(false)
  const fullscreen = useFullscreen(wrapper, video)
  return {
    wrapper,
    video,
    full: fullscreen.full,
    ready,
    reset: () => {
      setReady(false)
      setPaused(true)
      setFraction(0)
    },
    bar: {
      paused,
      muted,
      fraction,
      toggle: () => {
        toggleOn(video.current)
      },
      toggleMute: () => {
        const element = video.current
        if (element === null) return
        element.muted = !element.muted
        setMuted(element.muted)
      },
      toggleFullscreen: fullscreen.mode === undefined ? undefined : fullscreen.toggle,
      seekKey: (event) => {
        seekKeyOn(video.current, event)
      },
      seek: (event) => {
        seekOn(video.current, event)
      },
    },
    events: {
      onCanPlay: () => {
        setReady(true)
        onReady()
      },
      onPlay: () => {
        setPaused(false)
      },
      onPause: () => {
        setPaused(true)
      },
      onVolumeChange: (event) => {
        setMuted(event.currentTarget.muted)
      },
      onTimeUpdate: (event) => {
        const { currentTime, duration } = event.currentTarget
        setFraction(Number.isFinite(duration) && duration > 0 ? currentTime / duration : 0)
      },
    },
  }
}
