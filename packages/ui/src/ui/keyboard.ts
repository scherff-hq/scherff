import { useEffect, useState } from 'react'
import { useCoarsePointer } from './pointer'

export interface KeyboardState {
  open: boolean
  top: number | undefined
}

const CLOSED: KeyboardState = { open: false, top: undefined }
const SHRUNK_SHARE = 0.8

function typing(): boolean {
  const active = document.activeElement
  return active !== null && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT')
}

function shrunk(): boolean {
  const height = window.visualViewport?.height
  return height !== undefined && height < window.innerHeight * SHRUNK_SHARE
}

export function useKeyboard(): KeyboardState {
  const coarse = useCoarsePointer()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!coarse) return undefined
    const sync = (): void => {
      setOpen(typing() && shrunk())
    }
    const view = window.visualViewport
    document.addEventListener('focusin', sync)
    document.addEventListener('focusout', sync)
    view?.addEventListener('resize', sync)
    sync()
    return () => {
      document.removeEventListener('focusin', sync)
      document.removeEventListener('focusout', sync)
      view?.removeEventListener('resize', sync)
    }
  }, [coarse])
  return open ? { open, top: undefined } : CLOSED
}
