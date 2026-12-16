import { createIdleClock } from './presence-loop'

const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const

const clock = createIdleClock()

export const idleSeconds = (): number => clock.seconds()

export function watchPresence(changed: () => void): () => void {
  const input = (): void => {
    if (clock.touch()) changed()
  }
  window.addEventListener('focus', changed)
  window.addEventListener('blur', changed)
  document.addEventListener('visibilitychange', changed)
  for (const name of INPUT_EVENTS) window.addEventListener(name, input, { passive: true })
  return () => {
    window.removeEventListener('focus', changed)
    window.removeEventListener('blur', changed)
    document.removeEventListener('visibilitychange', changed)
    for (const name of INPUT_EVENTS) window.removeEventListener(name, input)
  }
}
