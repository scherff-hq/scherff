import { StyleSheet, View } from 'react-native'
import { ui } from '@scherff/client'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { useControl } from './context'
import { Bar, Dbtn } from './parts'

export function AddMachineButton(): React.JSX.Element {
  const { flows } = useControl()
  return (
    <Bar style={styles.bar}>
      <Dbtn testID="machine-add" label={ui('machine.add')} onPress={flows.addMachine} />
    </Bar>
  )
}

export function NoMachines(): React.JSX.Element {
  return (
    <View testID="no-machines" style={styles.empty}>
      <Txt testID="no-machines-hint" style={styles.hint}>
        {ui('machine.empty_hint')}
      </Txt>
      <AddMachineButton />
    </View>
  )
}

const styles = StyleSheet.create({
  empty: { flexDirection: 'column', alignItems: 'flex-start', gap: 8 },
  hint: { color: tokens.color.dim, fontSize: 14, lineHeight: 18.375 },
  bar: { marginTop: 8 },
})
