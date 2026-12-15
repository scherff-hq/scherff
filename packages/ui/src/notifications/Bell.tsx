import { notificationCount, ui } from '@scherff/client'
import { BarButton } from '../list/BarButton'
import { useAppState } from '../session'
import { useNotifications } from './context'

export function Bell(): React.JSX.Element {
  const { open, toggle } = useNotifications()
  const count = useAppState((state) => notificationCount(state))
  useAppState((state) => state.locale)
  return <BarButton testID="notify-bell" badgeTestID="notify-badge" title={ui('notify.open')} icon="bell" active={open} count={count} onPress={toggle} />
}
