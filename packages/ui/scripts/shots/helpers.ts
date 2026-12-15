import type { Locator } from 'playwright-core'
import type { Shot } from './session'

export function row(s: Shot, id: string): Locator {
  return s.page.locator(s.next ? `[data-testid="row-${id}"]` : `.trow[data-id="${id}"]`)
}

export function folderRow(s: Shot, title: string): Locator {
  return s.page.locator(s.next ? `[data-testid^="folder-"][title="${title}"],[data-testid^="plugin-"][title="${title}"]` : `.frow[title="${title}"]`)
}

export function listSel(s: Shot): { tree: string; search: string; live: string; menu: string; menuItem: string; resizer: string } {
  return s.next
    ? {
        tree: '[data-testid=tree]',
        search: '[data-testid=search]',
        live: '[data-testid=livesw]',
        menu: '[data-testid=menu]',
        menuItem: '[data-testid=menu-item]',
        resizer: '[data-testid=resizer]',
      }
    : { tree: '#tree', search: '.lhead input', live: '#livesw', menu: '.menu', menuItem: '.menu button', resizer: '#resizer' }
}

export function chatSel(s: Shot): {
  msg: string
  incoming: string
  outgoing: string
  scroller: string
  skeleton: string
  down: string
  older: string
  quote: string
} {
  return s.next
    ? {
        msg: '[data-testid=message]',
        incoming: '[data-testid=message][data-own=false]',
        outgoing: '[data-testid=message][data-own=true]',
        scroller: '[data-testid=scroller]',
        skeleton: '[data-testid=bubble-skeleton]',
        down: '[data-testid=down]',
        older: '[data-testid=older]',
        quote: '[data-testid=quote]',
      }
    : {
        msg: '#msgs .msg',
        incoming: '#msgs .msg.in',
        outgoing: '#msgs .msg.out',
        scroller: '#scroller',
        skeleton: '.sk-bubbles',
        down: '#down:not([hidden])',
        older: '#older:not([hidden])',
        quote: '#msgs .quote',
      }
}

export async function openChat(s: Shot, id: string): Promise<void> {
  await s.open()
  await row(s, id).scrollIntoViewIfNeeded()
  await row(s, id).click()
  await s.page.waitForSelector(chatSel(s).msg)
  await s.settle()
}

export function newest(s: Shot, selector: string): Locator {
  return s.next ? s.page.locator(selector).first() : s.page.locator(selector).last()
}

export async function scrollUp(s: Shot, pixels: number): Promise<void> {
  const sign = s.next ? 1 : -1
  await s.page.evaluate(
    ([sel, delta]) => {
      const scroller = document.querySelector(sel)
      if (scroller !== null) scroller.scrollTop += delta
    },
    [chatSel(s).scroller, sign * pixels] as const,
  )
}

export async function scrollToOldest(s: Shot): Promise<void> {
  await s.page.evaluate(
    ([sel, inverted]) => {
      const scroller = document.querySelector(sel)
      if (scroller !== null) scroller.scrollTop = inverted ? scroller.scrollHeight : 0
    },
    [chatSel(s).scroller, s.next] as const,
  )
}

export async function contextMenu(s: Shot, target: Locator): Promise<void> {
  const box = await target.boundingBox()
  if (box === null) throw new Error('no box for the context menu target')
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await target.evaluate(
    (el, point) => {
      el.dispatchEvent(new MouseEvent('contextmenu', { clientX: point.x, clientY: point.y, bubbles: true, cancelable: true }))
    },
    { x, y },
  )
  await s.page.waitForSelector(listSel(s).menu)
}

export function santralSel(s: Shot): {
  open: string
  ready: string
  section: (name: 'quota' | 'sessions' | 'settings' | 'devices') => string
  close: string
  connect: string
  pairing: string
} {
  return s.next
    ? {
        open: '[data-testid=ctl-open]',
        ready: '[data-testid=santral] [data-testid=quota]',
        section: (name) => `[data-testid=${name}]`,
        close: '[data-testid=session-close]',
        connect: '[data-testid=device-connect]',
        pairing: '[data-testid=device-qr], [data-testid=device-expired]',
      }
    : {
        open: '#ctl-open',
        ready: '#santral .dsec',
        section: (name) =>
          ({
            quota: '#santral .dsec:nth-of-type(2)',
            sessions: '#santral .dsec:nth-of-type(3)',
            settings: '#santral .dsec:nth-of-type(4)',
            devices: '#devices',
          })[name],
        close: '.csess .csact.danger',
        connect: '.cdev-connect',
        pairing: '.cdev-qr, .cdev-expired',
      }
}

export async function openSantral(s: Shot): Promise<void> {
  await s.open()
  await s.page.locator(santralSel(s).open).click()
  await s.page.waitForSelector(santralSel(s).ready)
  await s.page.waitForTimeout(400)
}

export async function scrollMessage(s: Shot, index: number, block: 'start' | 'center' = 'start'): Promise<void> {
  await s.page.evaluate(
    ([at, where, sel, inverted]) => {
      const nodes = [...document.querySelectorAll(sel)]
      if (inverted) nodes.reverse()
      nodes[at]?.scrollIntoView({ block: where as ScrollLogicalPosition })
    },
    [index, block, chatSel(s).msg, s.next] as const,
  )
}

export async function holdRoute(s: Shot, pattern: string): Promise<() => void> {
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await s.page.route(pattern, async (route) => {
    await gate
    await route.continue()
  })
  return release
}

export async function dragMid(s: Shot, handle: Locator, toX: number): Promise<void> {
  const box = await handle.boundingBox()
  if (box === null) throw new Error('no resizer box')
  await s.page.mouse.move(box.x + 2, box.y + 200)
  await s.page.mouse.down()
  await s.page.mouse.move(toX, box.y + 200, { steps: 6 })
}
