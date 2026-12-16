import type { ReactNode } from 'react'
import { ScrollView } from 'react-native'

export function SendGrid({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <ScrollView
      testID="sd-grid"
      style={{ flexShrink: 1, minHeight: 0 }}
      contentContainerStyle={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 8 } as never}
    >
      {children}
    </ScrollView>
  )
}
