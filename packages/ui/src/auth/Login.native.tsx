import { View } from 'react-native'
import { ui } from '@scherff/client'
import { useHost } from '../host'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { RevokedScreen } from './PairScreens'

export function Login(): React.JSX.Element {
  const host = useHost()
  if (host.pairAgain !== undefined) return <RevokedScreen onPairAgain={host.pairAgain} />
  return (
    <View testID="login" style={{ flex: 1, justifyContent: 'center', padding: 24, backgroundColor: tokens.color.bg }}>
      <Txt role="heading">{ui('login.title')}</Txt>
    </View>
  )
}
