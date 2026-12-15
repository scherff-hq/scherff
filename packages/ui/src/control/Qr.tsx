import { QUIET_ZONE, qrShape } from './qr-path'

export function Qr({ text, label }: { text: string; label: string }): React.JSX.Element {
  const { path, full } = qrShape(text)
  return (
    <div style={{ width: '100%', maxWidth: 260, borderRadius: 10, overflow: 'hidden', display: 'flex' }}>
      <svg
        data-testid="device-qr"
        role="img"
        aria-label={label}
        shapeRendering="crispEdges"
        viewBox={`${String(-QUIET_ZONE)} ${String(-QUIET_ZONE)} ${String(full)} ${String(full)}`}
        style={{ display: 'block', width: '100%', height: 'auto' }}
      >
        <rect x={-QUIET_ZONE} y={-QUIET_ZONE} width={full} height={full} fill="#ffffff" />
        <path d={path} fill="#000000" />
      </svg>
    </div>
  )
}
