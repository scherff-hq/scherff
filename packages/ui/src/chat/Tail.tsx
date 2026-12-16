const TAIL_IN = 'M8.5 0 L9 0 L9 12 L0 12 L0 8.5 A8.5 8.5 0 0 0 8.5 0 Z'
const TAIL_OUT = 'M0.5 0 L0 0 L0 12 L9 12 L9 8.5 A8.5 8.5 0 0 1 0.5 0 Z'

export function Tail({ own, color }: { own: boolean; color: string }): React.JSX.Element {
  return (
    <svg
      aria-hidden="true"
      height={12}
      width={9}
      viewBox="0 0 9 12"
      style={{ position: 'absolute', bottom: 0, pointerEvents: 'none', ...(own ? { right: -8 } : { left: -8 }) }}
    >
      <path d={own ? TAIL_OUT : TAIL_IN} fill={color} />
    </svg>
  )
}
