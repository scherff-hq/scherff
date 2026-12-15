import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { StyleSheet } from 'react-native'
import { Animate } from '../ui/Animate'
import { motion } from '../theme/motion'
import { createGestures } from './gestures'
import type { Gestures, Surface } from './gestures'
import { growFrom } from './motion'
import { useViewSize } from './view'
import { clampPan, fitBox, transformOf } from './zoom'
import type { Box, Pan, Size } from './zoom'

export interface StageProps {
  fileId: string
  url: string | undefined
  name: string
  natural: Size
  from: Box | undefined
  onNatural: (size: Size) => void
  onClose: () => void
  children: ReactNode
}

const UNZOOMED: Pan = { z: 1, tx: 0, ty: 0 }
const BACKDROP = 0.9

interface Live {
  surfaceRef: { current: HTMLDivElement | null }
  imgRef: { current: HTMLImageElement | null }
  pan: { current: Pan }
  paint: () => void
  fit: () => Box
  view: () => Size
}

function surfaceOf(live: Live): Surface {
  const { surfaceRef, imgRef, pan, paint } = live
  return {
    now: Date.now,
    view: live.view,
    fit: live.fit,
    pan: () => pan.current,
    set: (next) => {
      pan.current = clampPan(live.fit(), next, live.view())
      paint()
    },
    lift: (dy) => {
      const [img, surface] = [imgRef.current, surfaceRef.current]
      if (img === null || surface === null) return
      const { tx, ty, z } = pan.current
      img.style.transform = transformOf({ z, tx, ty: ty + dy })
      surface.style.backgroundColor = `rgba(0, 0, 0, ${String(BACKDROP * (1 - Math.min(1, Math.abs(dy) / live.view().h)))})`
    },
    settle: () => {
      const [img, surface] = [imgRef.current, surfaceRef.current]
      if (img === null || surface === null) return
      const from = img.style.transform
      surface.style.backgroundColor = ''
      paint()
      img.animate([{ transform: from }, { transform: img.style.transform }], { duration: motion.fast, easing: motion.easeCss })
    },
  }
}

function bind(surface: HTMLDivElement, img: HTMLImageElement, gestures: Gestures, close: () => void): () => void {
  const at = (event: MouseEvent): { x: number; y: number } => ({ x: event.clientX, y: event.clientY })
  const handlers: [string, (event: never) => void, AddEventListenerOptions?][] = [
    [
      'wheel',
      (event: WheelEvent) => {
        event.preventDefault()
        gestures.wheel({ dx: event.deltaX, dy: event.deltaY, mode: event.deltaMode, ctrl: event.ctrlKey, at: at(event) })
      },
      { passive: false },
    ],
    [
      'pointerdown',
      (event: PointerEvent) => {
        if (event.target !== surface && event.target !== img) return
        surface.setPointerCapture(event.pointerId)
        gestures.down(event.pointerId, at(event), event.target === img ? 'image' : 'backdrop', event.pointerType === 'touch')
      },
    ],
    [
      'pointermove',
      (event: PointerEvent) => {
        gestures.move(event.pointerId, at(event))
      },
    ],
    [
      'pointerup',
      (event: PointerEvent) => {
        gestures.up(event.pointerId, at(event), false)
      },
    ],
    [
      'pointercancel',
      (event: PointerEvent) => {
        gestures.up(event.pointerId, at(event), true)
      },
    ],
    [
      'click',
      (event: MouseEvent) => {
        if (event.target === surface && gestures.canClose()) close()
      },
    ],
  ]
  for (const [name, handler, options] of handlers) surface.addEventListener(name, handler as EventListener, options)
  return () => {
    for (const [name, handler, options] of handlers) surface.removeEventListener(name, handler as EventListener, options)
  }
}

export function Stage({ fileId, url, name, natural, from, onNatural, onClose, children }: StageProps): React.JSX.Element {
  const size = useViewSize()
  const fitted = useMemo(() => fitBox(natural, size), [natural, size])
  const surfaceRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const pan = useRef(UNZOOMED)
  const paint = useCallback(() => {
    const [img, surface] = [imgRef.current, surfaceRef.current]
    if (img === null || surface === null) return
    const zoomed = pan.current.z > 1
    img.style.transform = transformOf(pan.current)
    img.style.cursor = zoomed ? 'grab' : 'zoom-in'
    surface.setAttribute('data-zoomed', String(zoomed))
  }, [])
  useLayoutEffect(() => {
    pan.current = UNZOOMED
    paint()
  }, [fitted.x, fitted.y, fitted.w, fitted.h, fileId, paint])
  const currentView = useEffectEvent(() => size)
  const currentFit = useEffectEvent(() => fitted)
  const requestClose = useEffectEvent(onClose)
  useEffect(() => {
    const [root, img] = [surfaceRef.current, imgRef.current]
    if (root === null || img === null) return undefined
    const close = (): void => {
      requestClose()
    }
    const gestures = createGestures(surfaceOf({ surfaceRef, imgRef, pan, paint, fit: () => currentFit(), view: () => currentView() }), close)
    return bind(root, img, gestures, close)
  }, [paint])
  const opening = useEffectEvent(() => {
    if (imgRef.current !== null) growFrom(imgRef.current, from, fitted, transformOf(UNZOOMED))
  })
  useLayoutEffect(() => {
    opening()
  }, [])
  return (
    <Animate name="viewerFade" testID="viewer" role="dialog" style={styles.layer}>
      <div ref={surfaceRef} data-testid="viewer-surface" data-zoomed="false" style={surfaceStyle}>
        <img
          ref={imgRef}
          data-testid="viewer-image"
          alt={name}
          draggable={false}
          src={url}
          onLoad={(event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget
            if (naturalWidth > 0 && (naturalWidth !== natural.w || naturalHeight !== natural.h)) onNatural({ w: naturalWidth, h: naturalHeight })
          }}
          style={{ ...imageStyle, left: fitted.x, top: fitted.y, width: fitted.w, height: fitted.h }}
        />
        {children}
      </div>
    </Animate>
  )
}

const surfaceStyle: React.CSSProperties = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  overflow: 'hidden',
  touchAction: 'none',
  backgroundColor: `rgba(0, 0, 0, ${String(BACKDROP)})`,
}

const imageStyle = {
  position: 'absolute',
  maxWidth: 'none',
  transformOrigin: '0 0',
  userSelect: 'none',
  WebkitUserDrag: 'none',
  willChange: 'transform',
  cursor: 'zoom-in',
} as React.CSSProperties

const styles = StyleSheet.create({
  layer: { position: 'fixed' as never, top: 0, right: 0, bottom: 0, left: 0, zIndex: 50 },
})
