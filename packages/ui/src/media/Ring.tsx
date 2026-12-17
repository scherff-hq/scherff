export interface RingProps {
  progress: number
  size: number
  color: string
}

const STROKE = 3

export function Ring({ progress, size, color }: RingProps): React.JSX.Element {
  const radius = (size - STROKE) / 2
  const length = 2 * Math.PI * radius
  const shown = Math.min(1, Math.max(0.08, progress))
  return (
    <svg
      data-testid="file-ring"
      data-progress={String(Math.round(progress * 100))}
      aria-hidden="true"
      fill="none"
      height={size}
      viewBox={`0 0 ${String(size)} ${String(size)}`}
      width={size}
      style={{ position: 'absolute', top: 0, left: 0, transform: 'rotate(-90deg)' }}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        stroke={color}
        strokeLinecap="round"
        strokeWidth={STROKE}
        strokeDasharray={`${String(length * shown)} ${String(length)}`}
      />
    </svg>
  )
}
