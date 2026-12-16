import type { ReactNode } from 'react'

export function Tip({ children }: { text: string; children: ReactNode }): React.JSX.Element {
  return <>{children}</>
}
