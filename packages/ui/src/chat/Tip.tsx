import type { ReactNode } from 'react'

export function Tip({ text, children }: { text: string; children: ReactNode }): React.JSX.Element {
  return (
    <div title={text} style={{ display: 'contents' }}>
      {children}
    </div>
  )
}
