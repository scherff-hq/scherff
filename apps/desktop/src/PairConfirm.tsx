import { ui } from '@scherff/client'
import { tokens } from '@scherff/ui'
import type { Fetcher } from './fetch'
import { hubName } from './link'
import type { PairTarget } from './link'
import { usePairing } from './usePairing'

export interface PairConfirmProps {
  target: PairTarget
  current: string | undefined
  fetcher: Fetcher
  deviceName: string
  appVersion: string
  onPaired: (origin: string, token: string) => void
  onCancel: () => void
}

const { color, font } = tokens

const styles = {
  backdrop: { position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: color.day, fontFamily: font.family },
  card: {
    width: 420,
    maxWidth: '90%',
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
    padding: 24,
    borderRadius: 24,
    background: color.panel,
    color: color.text,
  },
  row: { display: 'flex', gap: 12, justifyContent: 'flex-end' },
  button: { padding: '10px 16px', borderRadius: 12, border: 'none', background: color.accent, color: color.onAccent, font: 'inherit', cursor: 'pointer' },
  cancel: { padding: '10px 16px', borderRadius: 12, border: 'none', background: color.field, color: color.text, font: 'inherit', cursor: 'pointer' },
  note: { margin: 0, color: color.dim },
  error: { margin: 0, color: color.err },
} as const

export function PairConfirm({ target, current, fetcher, deviceName, appVersion, onPaired, onCancel }: PairConfirmProps): React.JSX.Element {
  const { error, busy, start } = usePairing(fetcher, deviceName, appVersion, onPaired)
  const hub = hubName(target.origin)
  const replacing = current !== undefined && current !== target.origin
  const confirm = (): void => {
    start(target)
  }
  return (
    <div data-testid="desktop-confirm" role="dialog" style={styles.backdrop}>
      <div style={styles.card}>
        <h2 style={{ margin: 0 }}>{ui('app.confirm_title', { hub })}</h2>
        <p style={styles.note}>{ui('desktop.confirm_body')}</p>
        {replacing ? <p style={styles.note}>{ui('desktop.confirm_replace', { current: hubName(current), hub })}</p> : null}
        {error === undefined ? null : (
          <p data-testid="desktop-confirm-error" role="alert" style={styles.error}>
            {error}
          </p>
        )}
        <div style={styles.row}>
          <button data-testid="desktop-confirm-no" onClick={onCancel} style={styles.cancel} type="button">
            {ui('app.confirm_no')}
          </button>
          <button data-testid="desktop-confirm-yes" disabled={busy} onClick={confirm} style={styles.button} type="button">
            {ui(replacing ? 'app.confirm_replace_yes' : 'app.confirm_yes')}
          </button>
        </div>
      </div>
    </div>
  )
}
