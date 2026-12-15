import { useEffect } from 'react'
import { totalUnread } from '@scherff/client'
import { faviconUri } from '../assets/favicon'
import { faviconUnreadUri } from '../assets/favicon-unread'
import { useAppState } from '../session'

export function Favicon(): null {
  const unread = useAppState((state) => totalUnread(state) > 0)
  useEffect(() => {
    let link = document.querySelector('link[rel=icon]')
    if (link === null) {
      link = document.createElement('link')
      link.setAttribute('rel', 'icon')
      document.head.append(link)
    }
    const href = unread ? faviconUnreadUri : faviconUri
    if (link.getAttribute('href') !== href) link.setAttribute('href', href)
  }, [unread])
  return null
}
