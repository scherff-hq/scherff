import { useEffect } from 'react'
import { ui } from '@scherff/client'
import { useAppState } from '../session'

export function Head(): null {
  const locale = useAppState((state) => state.locale)
  useEffect(() => {
    document.documentElement.lang = locale
    document.title = ui('app.title')
  }, [locale])
  return null
}
