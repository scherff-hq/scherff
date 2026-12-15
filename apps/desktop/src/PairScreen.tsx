import type { Fetcher } from './fetch'
import { useEffect, useRef } from 'react'
import { ui } from '@scherff/client'
import { tokens } from '@scherff/ui'
import { parsePairInput } from './link'
import type { PairTarget } from './link'
import { usePairing } from './usePairing'

export interface PairScreenProps {
  fetcher: Fetcher
  deviceName: string
  appVersion: string
  revoked: boolean
  onPaired: (origin: string, token: string) => void
}

const { color, font } = tokens

const styles = {
  page: { display: 'flex', flex: 1, alignItems: 'center', justifyContent: 'center', background: color.bg, color: color.text, fontFamily: font.family },
  card: { width: 420, maxWidth: '90%', display: 'flex', flexDirection: 'column', gap: 12, padding: 24, borderRadius: 24, background: color.panel },
  field: { padding: 12, borderRadius: 12, border: 'none', background: color.field, color: color.text, font: 'inherit' },
  button: { padding: 12, borderRadius: 12, border: 'none', background: color.accent, color: color.onAccent, font: 'inherit', cursor: 'pointer' },
  note: { margin: 0, color: color.dim },
  error: { margin: 0, color: color.err },
} as const

export function PairScreen({ fetcher, deviceName, appVersion, revoked, onPaired }: PairScreenProps): React.JSX.Element {
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    field.current?.focus()
  }, [])
  const { error, busy, fail, start } = usePairing(fetcher, deviceName, appVersion, onPaired)
  const submit = (event: React.SyntheticEvent): void => {
    event.preventDefault()
    const target: PairTarget | undefined = parsePairInput(field.current?.value ?? '')
    if (target === undefined) {
      fail(ui('app.pair_link_invalid'))
      return
    }
    start(target)
  }
  return (
    <main data-testid="desktop-pair" style={styles.page}>
      <form data-testid="desktop-pair-form" onSubmit={submit} style={styles.card}>
        <h1 style={{ margin: 0 }}>{ui(revoked ? 'desktop.revoked_title' : 'desktop.pair_title')}</h1>
        <p style={styles.note}>{ui(revoked ? 'app.revoked_body' : 'desktop.pair_hint')}</p>
        <input
          aria-label={ui('app.pair_field')}
          data-testid="desktop-pair-field"
          placeholder={ui('app.pair_field')}
          ref={field}
          spellCheck={false}
          style={styles.field}
          type="text"
        />
        {error === undefined ? null : (
          <p data-testid="desktop-pair-error" role="alert" style={styles.error}>
            {error}
          </p>
        )}
        <button disabled={busy} style={styles.button} type="submit">
          {ui(busy ? 'app.pairing' : 'app.pair_continue')}
        </button>
      </form>
    </main>
  )
}
