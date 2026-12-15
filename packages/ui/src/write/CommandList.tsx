import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type { Command } from '@scherff/client'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'
import { useComposer, useComposerControl } from './context'

function Row({
  command,
  active,
  innerRef,
  onPick,
  onHover,
}: {
  command: Command
  active: boolean
  innerRef: RefObject<HTMLButtonElement | null> | undefined
  onPick: () => void
  onHover: () => void
}): React.JSX.Element {
  const fast = motion.transitions.control[0]
  return (
    <button
      ref={innerRef}
      type="button"
      data-testid="cmd"
      data-current={active ? 'true' : 'false'}
      role="option"
      aria-selected={active}
      onMouseDown={(event) => {
        event.preventDefault()
      }}
      onClick={() => {
        onPick()
      }}
      onMouseMove={() => {
        onHover()
      }}
      style={{
        display: 'flex',
        alignItems: 'baseline',
        gap: 12,
        width: '100%',
        padding: '9px 12px',
        border: 0,
        borderRadius: 8,
        background: active ? tokens.color.hover : 'none',
        color: 'inherit',
        font: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
        transition: `background-color ${String(fast?.duration ?? 0)}ms ${fast?.easing ?? 'ease'}`,
      }}
    >
      <span data-testid="cmd-name" style={{ flex: 'none', fontWeight: 600, color: tokens.color.accentL }}>
        {command.name}
      </span>
      <span
        data-testid="cmd-desc"
        style={{ minWidth: 0, overflow: 'hidden', color: tokens.color.dim, fontSize: 14, textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
      >
        {command.description}
      </span>
    </button>
  )
}

export function CommandList(): React.JSX.Element | null {
  const snap = useComposer()
  const control = useComposerControl()
  const current = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    const node = current.current
    if (node !== null && 'scrollIntoView' in node) node.scrollIntoView({ block: 'nearest' })
  }, [snap.picked, snap.menuOpen])
  if (!snap.menuOpen || snap.commands.length === 0) return null
  return (
    <div
      data-testid="cmdlist"
      role="listbox"
      style={{
        position: 'absolute',
        left: 10,
        bottom: '100%',
        width: 'min(460px, calc(100% - 20px))',
        maxHeight: '40vh',
        overflowY: 'auto',
        padding: 6,
        borderRadius: 12,
        background: tokens.color.menu,
        boxShadow: `0 6px 24px ${tokens.shadow.shadowStrong}`,
        zIndex: 6,
        boxSizing: 'border-box',
      }}
    >
      <Animate name="commandListPop" style={{ transformOrigin: 'bottom left' }}>
        {snap.commands.map((command, index) => (
          <Row
            key={command.name}
            command={command}
            active={index === snap.picked}
            innerRef={index === snap.picked ? current : undefined}
            onPick={() => {
              control.pick(index)
            }}
            onHover={() => {
              control.hover(index)
            }}
          />
        ))}
      </Animate>
    </div>
  )
}
