export interface Frame {
  opacity?: number
  translateX?: number | string
  translateY?: number | string
  scale?: number
  rotate?: string
  filter?: string
  backgroundColor?: string
}

export interface Animation {
  keyframes: string
  duration: number
  easing: string
  delay?: number
  iterations?: number | 'infinite'
  fill?: 'forwards' | 'both'
  origin?: string
}

interface TransitionPart {
  property: string
  duration: number
  easing: string
  delay?: number
}

const EASE_CSS = 'cubic-bezier(0.2, 0.8, 0.2, 1)'
const FAST = 140
const MED = 200
const LOADER_DELAY = 150
const REVEAL = 150

function ease(keyframes: string, duration: number = MED, extra: Partial<Animation> = {}): Animation {
  return { keyframes, duration, easing: EASE_CSS, ...extra }
}

function out(keyframes: string, duration: number): Animation {
  return { keyframes, duration, easing: 'ease-out' }
}

function part(duration: number, easing: string, ...properties: string[]): TransitionPart[] {
  return properties.map((property) => ({ property, duration, easing }))
}

const keyframes: Record<string, Record<string, Frame>> = {
  'msg-in': { from: { opacity: 0, translateY: 10, scale: 0.97 }, to: { opacity: 1, translateY: 0, scale: 1 } },
  pop: { from: { opacity: 0, scale: 0.92 }, to: { opacity: 1, scale: 1 } },
  'fade-in': { from: { opacity: 0 }, to: { opacity: 1 } },
  'fade-out': { from: { opacity: 1 }, to: { opacity: 0 } },
  'drop-in': { from: { opacity: 0, translateY: -6 }, to: { opacity: 1, translateY: 0 } },
  'rise-in': { from: { opacity: 0, translateY: 6 }, to: { opacity: 1, translateY: 0 } },
  'toast-in': { from: { opacity: 0, translateY: 8 }, to: { opacity: 1, translateY: 0 } },
  'dlg-in': {
    from: { opacity: 0, translateX: '-50%', translateY: '-50%', scale: 0.94 },
    to: { opacity: 1, translateX: '-50%', translateY: '-50%', scale: 1 },
  },
  'slide-in': { from: { translateX: 24 }, to: { translateX: 0 } },
  'sheet-up': { from: { opacity: 0, translateY: 32 }, to: { opacity: 1, translateY: 0 } },
  'swap-a': { from: { opacity: 0, translateY: 6 }, to: { opacity: 1, translateY: 0 } },
  'swap-b': { from: { opacity: 0, translateY: 6 }, to: { opacity: 1, translateY: 0 } },
  'chev-open': { from: { rotate: '-90deg' }, to: { rotate: '0deg' } },
  'chev-close': { from: { rotate: '0deg' }, to: { rotate: '-90deg' } },
  pulse: { '0%': { opacity: 1 }, '50%': { opacity: 0.35 }, '100%': { opacity: 1 } },
  'flash-msg': { from: { filter: 'brightness(1.8)' }, to: { filter: 'none' } },
  'kb-flash': { from: { backgroundColor: '#8774e1' } },
  'ld-in': { to: { opacity: 1 } },
  'sd-spin': { to: { rotate: '360deg' } },
  'sk-sweep': { from: { translateX: '-100%' }, to: { translateX: '100%' } },
}

const animations = {
  messageEnter: ease('msg-in'),
  messageEnterOut: ease('msg-in', MED, { origin: 'right bottom' }),
  messageEnterIn: ease('msg-in', MED, { origin: 'left bottom' }),
  messageFlash: out('flash-msg', 1200),
  keyFlash: out('kb-flash', 350),
  menuPop: ease('pop'),
  scrollDownPop: ease('pop'),
  commandListPop: ease('pop'),
  sendBoxPop: ease('pop'),
  contextRise: ease('rise-in'),
  sheetUp: ease('sheet-up'),
  controlRise: ease('rise-in'),
  terminalRise: ease('rise-in'),
  toastIn: ease('toast-in'),
  dropFade: out('fade-in', FAST),
  dialogFade: out('fade-in', MED),
  viewerFade: out('fade-in', MED),
  dialogIn: ease('dlg-in'),
  paneSwapA: ease('swap-a'),
  paneSwapB: ease('swap-b'),
  nestedOpen: ease('drop-in'),
  chevronOpen: ease('chev-open'),
  chevronClose: ease('chev-close'),
  statusPulse: { keyframes: 'pulse', duration: 1600, easing: 'ease-in-out', iterations: 'infinite' },
  panelSlideIn: ease('slide-in'),
  chatCoverOut: ease('fade-out', REVEAL, { fill: 'forwards' }),
  skeletonSweep: { keyframes: 'sk-sweep', duration: 1400, easing: 'ease-in-out', iterations: 'infinite' },
  spinner: { keyframes: 'sd-spin', duration: 800, easing: 'linear', iterations: 'infinite' },
  loaderReveal: { keyframes: 'ld-in', duration: 0.01, easing: 'linear', delay: LOADER_DELAY, fill: 'forwards' },
} satisfies Record<string, Animation>

const transitions = {
  control: [...part(FAST, 'ease', 'background-color', 'color', 'border-color', 'opacity'), ...part(FAST, EASE_CSS, 'transform')],
  rowHover: part(FAST, 'ease', 'background'),
  chevron: part(MED, EASE_CSS, 'transform'),
  switchKnob: part(MED, EASE_CSS, 'transform'),
  queueDot: part(MED, EASE_CSS, 'opacity', 'transform'),
  resizerHandle: part(FAST, 'ease', 'opacity'),
  messageTools: part(FAST, 'ease', 'opacity'),
  keyboardButton: part(FAST, 'ease', 'background'),
  busyButton: [{ property: 'color', duration: 0, easing: 'linear', delay: LOADER_DELAY }],
} satisfies Record<string, TransitionPart[]>

export const motion = {
  fast: FAST,
  med: MED,
  ease: [0.2, 0.8, 0.2, 1] as const,
  easeCss: EASE_CSS,
  loaderDelay: LOADER_DELAY,
  revealMs: REVEAL,
  pressScale: 0.97,
  viewerOpen: { duration: 240, easing: EASE_CSS },
  smoothScroll: 'smooth',
  keyframes,
  animations,
  transitions,
  reducedMotion: {
    duration: 0.01,
    delay: 0,
    iterations: 1,
    loaderDelay: LOADER_DELAY,
    spinnerDelay: 0,
    skeletonSweep: 'none',
    smoothScroll: false,
  },
} as const
