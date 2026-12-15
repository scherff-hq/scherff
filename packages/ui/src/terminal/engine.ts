import { createContext } from 'react'
import type { ScreenFactory } from './screen'
import { xtermScreen } from './xtermScreen'

export type ScreenEngine = (host: HTMLElement) => ScreenFactory

export const ScreenEngineContext = createContext<ScreenEngine>(xtermScreen)
