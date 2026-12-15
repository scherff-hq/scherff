import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import type { Shown } from '@scherff/client'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'
import { motion } from '../theme/motion'
import { isStill } from '../ui/animation'
import { useReducedMotion } from '../ui/useReducedMotion'
import type { MenuApi, MenuItem, MenuOptions } from './menuTypes'
import { useMenuState } from './menuState'
import type { Point } from './press'

interface Open {
  at: Point
  title: Shown | undefined
  items: MenuItem[]
  owner: string | undefined
}

const MENU_EDGE = 6

const MenuContext = createContext<MenuApi | undefined>(undefined)

export function useMenu(): MenuApi {
  const api = useContext(MenuContext)
  if (api === undefined) throw new Error('useMenu needs a MenuProvider')
  return api
}

function usePlace(ref: RefObject<HTMLDivElement | null>, open: Open, start: number): Point | undefined {
  const [place, setPlace] = useState<Point | undefined>(undefined)
  useLayoutEffect(() => {
    const fit = (scale: number): void => {
      const box = ref.current?.getBoundingClientRect()
      const rect = box === undefined ? undefined : { width: box.width * scale, height: box.height * scale }
      const width = window.innerWidth
      const height = window.innerHeight
      setPlace({
        x: Math.max(MENU_EDGE, Math.min(open.at.x, width - (rect?.width ?? 0) - MENU_EDGE)),
        y: Math.max(MENU_EDGE, Math.min(open.at.y, height - (rect?.height ?? 0) - MENU_EDGE)),
      })
    }
    fit(start)
    const refit = (): void => {
      fit(1)
    }
    window.addEventListener('resize', refit)
    return () => {
      window.removeEventListener('resize', refit)
    }
  }, [ref, open, start])
  return place
}

function Popup({ open, close }: { open: Open; close: () => void }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const reduced = useReducedMotion()
  const start = isStill('menuPop', reduced) ? 1 : (motion.keyframes.pop?.from?.scale ?? 1)
  const place = usePlace(ref, open, start)
  return (
    <div
      ref={ref}
      data-testid="menu"
      role="menu"
      style={{
        position: 'fixed',
        left: place?.x ?? 0,
        top: place?.y ?? 0,
        visibility: place === undefined ? 'hidden' : 'visible',
        zIndex: 30,
        minWidth: 200,
        maxWidth: '80vw',
        maxHeight: '70vh',
        overflowY: 'auto',
        padding: MENU_EDGE,
        borderRadius: 12,
        background: tokens.color.menu,
        boxShadow: `0 6px 24px ${tokens.shadow.shadowStrong}`,
        color: tokens.color.text,
        fontFamily: tokens.font.family,
        fontSize: tokens.font.size,
        lineHeight: tokens.font.lineHeight,
      }}
    >
      <Animate name="menuPop" style={{ transformOrigin: 'top left' }}>
        {open.title === undefined ? null : (
          <div
            data-testid="menu-title"
            style={{ padding: '6px 12px', color: tokens.color.dim, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {open.title}
          </div>
        )}
        {open.items.map((item, at) => (
          <Item key={at} item={item} close={close} />
        ))}
      </Animate>
    </div>
  )
}

function Item({ item, close }: { item: MenuItem; close: () => void }): React.JSX.Element {
  const [hot, setHot] = useState(false)
  const fast = motion.transitions.control[0]
  return (
    <button
      data-testid="menu-item"
      role="menuitem"
      aria-current={item.current === true ? 'true' : undefined}
      disabled={item.disabled === true}
      onClick={(event) => {
        event.stopPropagation()
        if (item.keep !== true) close()
        item.run()
      }}
      onMouseEnter={() => {
        setHot(true)
      }}
      onMouseLeave={() => {
        setHot(false)
      }}
      style={{
        display: 'block',
        width: '100%',
        padding: '10px 14px',
        paddingLeft: item.indent === undefined ? 14 : 14 + item.indent * 14,
        border: 0,
        borderRadius: 8,
        background: hot && item.disabled !== true ? tokens.color.hover : 'none',
        color: item.danger === true ? tokens.color.err : item.current === true ? tokens.color.accentL : 'inherit',
        font: 'inherit',
        fontSize: 15,
        textAlign: 'left',
        cursor: 'pointer',
        transition: `background-color ${String(fast?.duration ?? 0)}ms ${fast?.easing ?? 'ease'}`,
      }}
    >
      {item.label}
    </button>
  )
}

const build = (at: Point, title: Shown | undefined, items: MenuItem[], options?: MenuOptions): Open => ({ at, title, items, owner: options?.owner })

export function MenuProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const { open, close, api } = useMenuState(build)
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('click', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('click', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [close])
  return (
    <MenuContext.Provider value={api}>
      {children}
      {open === undefined ? null : <Popup open={open} close={close} />}
    </MenuContext.Provider>
  )
}
