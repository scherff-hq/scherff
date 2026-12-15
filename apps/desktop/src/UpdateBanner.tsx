import { useState, useSyncExternalStore } from 'react'
import { ui } from '@scherff/client'
import { tokens } from '@scherff/ui'
import type { Updates } from './updates'

const { color, font } = tokens

const styles = {
  bar: {
    position: 'fixed',
    left: 16,
    right: 16,
    bottom: 16,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: '12px 16px',
    borderRadius: 16,
    background: color.panel,
    color: color.text,
    fontFamily: font.family,
  },
  button: { padding: '8px 14px', borderRadius: 12, border: 'none', background: color.accent, color: color.onAccent, font: 'inherit', cursor: 'pointer' },
} as const

export function UpdateBanner({ updates }: { updates: Updates }): React.JSX.Element | null {
  const ready = useSyncExternalStore(updates.subscribe, updates.ready)
  const [failure, setFailure] = useState<string | undefined>(undefined)
  if (!ready) return null
  return (
    <div data-testid="desktop-update" role="status" style={styles.bar}>
      <span>{failure === undefined ? ui('desktop.update_ready') : ui('desktop.update_restart_failed', { reason: failure })}</span>
      <button
        data-testid="desktop-update-restart"
        onClick={() => {
          updates.restart().catch((error: unknown) => {
            setFailure(error instanceof Error ? error.message : String(error))
          })
        }}
        style={styles.button}
        type="button"
      >
        {ui('desktop.update_restart')}
      </button>
    </div>
  )
}
