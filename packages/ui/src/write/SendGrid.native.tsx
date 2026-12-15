import type { ReactNode } from 'react'
import { ScrollView } from 'react-native'

export function SendGrid({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <ScrollView testID="sd-grid" style={{ flexShrink: 1, minHeight: 0 }} contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {children}
    </ScrollView>
  )
}
