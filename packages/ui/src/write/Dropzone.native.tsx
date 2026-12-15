import type { ReactNode } from 'react'
import { createContext } from 'react'
import { View } from 'react-native'

export const DropBlockContext = createContext<() => boolean>(() => false)

export function Dropzone({ children }: { children: ReactNode }): React.JSX.Element {
  return <View style={{ flex: 1, minHeight: 0, position: 'relative' }}>{children}</View>
}
