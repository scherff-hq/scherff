import { useCallback, useEffect, useRef, useState } from 'react'
import type { Gallery, GalleryAccess, GalleryItem } from '../host'

const PAGE = 60

export interface Recent {
  access: GalleryAccess | undefined
  items: GalleryItem[]
  loaded: boolean
  more: () => void
  ask: () => void
}

export function useGallery(gallery: Gallery): Recent {
  const [access, setAccess] = useState<GalleryAccess | undefined>(undefined)
  const [items, setItems] = useState<GalleryItem[]>([])
  const [loaded, setLoaded] = useState(false)
  const run = useRef(0)
  const page = useRef({ offset: 0, busy: false, done: false })

  const load = useCallback(
    async (turn: number): Promise<void> => {
      const current = page.current
      if (current.busy || current.done) return
      current.busy = true
      const found = await gallery.recent(current.offset, PAGE).catch(() => [])
      if (turn !== run.current) return
      current.busy = false
      current.offset += found.length
      current.done = found.length < PAGE
      setItems((before) => {
        const known = new Set(before.map((item) => item.id))
        return [...before, ...found.filter((item) => !known.has(item.id))]
      })
      setLoaded(true)
    },
    [gallery],
  )

  const ask = useCallback(() => {
    const turn = (run.current += 1)
    void gallery
      .access()
      .catch((): GalleryAccess => 'denied')
      .then((next) => {
        if (turn !== run.current) return
        page.current = { offset: 0, busy: false, done: false }
        setItems([])
        setLoaded(false)
        setAccess(next)
        if (next !== 'denied') void load(turn)
      })
  }, [gallery, load])

  useEffect(() => {
    ask()
    return () => {
      run.current += 1
    }
  }, [ask])

  const more = useCallback(() => {
    if (access !== undefined && access !== 'denied') void load(run.current)
  }, [access, load])

  return { access, items, loaded, more, ask }
}
