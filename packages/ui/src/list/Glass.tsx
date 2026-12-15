import { tokens } from '../theme/tokens'

export function Glass(): React.JSX.Element {
  return (
    <svg aria-hidden="true" fill="none" height={20} viewBox="0 0 24 24" width={20} style={{ flex: 'none' }}>
      <circle cx={10.5} cy={10.5} r={6.5} stroke={tokens.color.dim} strokeLinecap="round" strokeWidth={1.8} />
      <path d="M15.5 15.5 21 21" stroke={tokens.color.dim} strokeLinecap="round" strokeWidth={1.8} />
    </svg>
  )
}
