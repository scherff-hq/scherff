import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { Animated, Easing, Image, PanResponder, StyleSheet, View } from 'react-native'
import type { GestureResponderEvent } from 'react-native'
import { motion } from '../theme/motion'
import { createGestures } from './gestures'
import type { Gestures, Surface } from './gestures'
import type { StageProps } from './Stage'
import { useViewSize } from './view'
import { clampPan, fitBox } from './zoom'
import type { Box, Pan, Point, Size } from './zoom'

export type { StageProps } from './Stage'

const UNZOOMED: Pan = { z: 1, tx: 0, ty: 0 }
const BACKDROP = 0.9

interface Values {
  tx: Animated.Value
  ty: Animated.Value
  z: Animated.Value
  lift: Animated.Value
  grow: Animated.Value
}

interface Latest {
  fit: Box
  view: Size
  close: () => void
}

function inside(box: Box, pan: Pan, at: Point): boolean {
  const x = box.x + pan.tx
  const y = box.y + pan.ty
  return at.x >= x && at.x <= x + box.w * pan.z && at.y >= y && at.y <= y + box.h * pan.z
}

function paint(values: Values, fit: Box, pan: Pan): void {
  values.z.setValue(pan.z)
  values.tx.setValue(pan.tx + (fit.w * (pan.z - 1)) / 2)
  values.ty.setValue(pan.ty + (fit.h * (pan.z - 1)) / 2)
}

function surfaceOf(values: Values, pan: { current: Pan }, latest: Latest): Surface {
  return {
    now: Date.now,
    view: () => latest.view,
    fit: () => latest.fit,
    pan: () => pan.current,
    set: (next) => {
      pan.current = clampPan(latest.fit, next, latest.view)
      paint(values, latest.fit, pan.current)
    },
    lift: (dy) => {
      values.lift.setValue(dy)
    },
    settle: () => {
      Animated.timing(values.lift, { toValue: 0, duration: motion.fast, easing: Easing.bezier(0.2, 0.8, 0.2, 1), useNativeDriver: true }).start()
    },
  }
}

function touchesOf(event: GestureResponderEvent): { id: number; at: Point }[] {
  return event.nativeEvent.touches.map((touch) => ({ id: touch.identifier, at: { x: touch.pageX, y: touch.pageY } }))
}

function responderOf(gestures: Gestures, latest: Latest, pan: { current: Pan }): ReturnType<typeof PanResponder.create> {
  const known = new Map<number, Point>()
  const sync = (event: GestureResponderEvent): void => {
    const current = touchesOf(event)
    for (const { id, at } of current) {
      if (known.has(id)) gestures.move(id, at)
      else gestures.down(id, at, inside(latest.fit, pan.current, at) ? 'image' : 'backdrop', true)
      known.set(id, at)
    }
    for (const [id, at] of [...known]) {
      if (current.some((touch) => touch.id === id)) continue
      known.delete(id)
      if (gestures.up(id, at, false)) latest.close()
    }
  }
  const end = (cancelled: boolean) => (): void => {
    for (const [id, at] of [...known]) {
      known.delete(id)
      if (gestures.up(id, at, cancelled) && !cancelled) latest.close()
    }
  }
  return PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: sync,
    onPanResponderMove: sync,
    onPanResponderRelease: end(false),
    onPanResponderTerminate: end(true),
  })
}

function createControl(values: Values, first: Latest) {
  const latest = { ...first }
  const pan: { current: Pan } = { current: UNZOOMED }
  const gestures = createGestures(surfaceOf(values, pan, latest), () => {
    latest.close()
  })
  return {
    responder: responderOf(gestures, latest, pan),
    sync: (next: Latest): void => {
      Object.assign(latest, next)
    },
    reset: (): void => {
      pan.current = UNZOOMED
      paint(values, latest.fit, UNZOOMED)
    },
  }
}

function useOpening(values: Values): void {
  useEffect(() => {
    values.grow.setValue(0)
    Animated.timing(values.grow, {
      toValue: 1,
      duration: motion.viewerOpen.duration,
      easing: Easing.bezier(0.2, 0.8, 0.2, 1),
      useNativeDriver: true,
    }).start()
  }, [values])
}

function growStyle(values: Values, from: Box | undefined, fit: Box): object {
  if (from === undefined) return {}
  const sx = from.w / fit.w
  const sy = from.h / fit.h
  const mix = (a: number, b: number): Animated.AnimatedInterpolation<number> => values.grow.interpolate({ inputRange: [0, 1], outputRange: [a, b] })
  return {
    transform: [
      { translateX: mix(from.x - fit.x + (fit.w * (sx - 1)) / 2, 0) },
      { translateY: mix(from.y - fit.y + (fit.h * (sy - 1)) / 2, 0) },
      { scaleX: mix(sx, 1) },
      { scaleY: mix(sy, 1) },
    ],
  }
}

export function Stage({ fileId, url, natural, onNatural, onClose, from, children }: StageProps): React.JSX.Element {
  const size = useViewSize()
  const fitted = useMemo(() => fitBox(natural, size), [natural, size])
  const values = useMemo<Values>(
    () => ({ tx: new Animated.Value(0), ty: new Animated.Value(0), z: new Animated.Value(1), lift: new Animated.Value(0), grow: new Animated.Value(0) }),
    [],
  )
  const [control] = useState(() => createControl(values, { fit: fitted, view: size, close: onClose }))
  useLayoutEffect(() => {
    control.sync({ fit: fitted, view: size, close: onClose })
  })
  useEffect(() => {
    control.reset()
  }, [fitted.x, fitted.y, fitted.w, fitted.h, fileId, control])
  const { responder } = control
  useOpening(values)
  const backdrop = values.lift.interpolate({ inputRange: [-size.h, 0, size.h], outputRange: [0, BACKDROP, 0], extrapolate: 'clamp' })
  return (
    <Animated.View testID="viewer" role="dialog" style={[styles.layer, { opacity: values.grow }]}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000000', opacity: backdrop }]} />
      <View testID="viewer-surface" style={StyleSheet.absoluteFill} {...responder.panHandlers}>
        <Animated.View style={[styles.frame, { left: fitted.x, top: fitted.y, width: fitted.w, height: fitted.h }, growStyle(values, from, fitted)]}>
          <Animated.View style={[styles.fill, { transform: [{ translateY: values.lift }] }]}>
            <Animated.View style={[styles.fill, { transform: [{ translateX: values.tx }, { translateY: values.ty }, { scale: values.z }] }]}>
              {url === undefined ? null : (
                <Image
                  resizeMode="contain"
                  resizeMethod="scale"
                  source={{ uri: url }}
                  style={styles.fill}
                  onLoad={(event) => {
                    const { width: w, height: h } = event.nativeEvent.source
                    if (w > 0 && (w !== natural.w || h !== natural.h)) onNatural({ w, h })
                  }}
                />
              )}
            </Animated.View>
          </Animated.View>
        </Animated.View>
        {children}
      </View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 50 },
  frame: { position: 'absolute' },
  fill: { width: '100%', height: '100%' },
})
