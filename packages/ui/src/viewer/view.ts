import { useEffect, useState } from 'react'
import type { Size } from './zoom'

function current(): Size {
  return { w: window.innerWidth, h: window.innerHeight }
}

export function useViewSize(): Size {
  const [size, setSize] = useState(current)
  useEffect(() => {
    const onResize = (): void => {
      setSize(current())
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
    }
  }, [])
  return size
}
