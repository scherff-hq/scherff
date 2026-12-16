import { useEffect } from 'react'

export function useForeground(markRead: () => void): void {
  useEffect(() => {
    const onVisible = (): void => {
      if (!document.hidden) markRead()
    }
    window.addEventListener('focus', markRead)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', markRead)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [markRead])
}
