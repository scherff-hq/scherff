import { API, GEMINI, LAB } from '../ids'
import { contextMenu, dragMid, folderRow, listSel, row } from './helpers'
import type { Screen } from './session'

export const listScreens: Screen[] = [
  {
    group: 'list',
    name: 'default',
    async run(s) {
      await s.open()
      await s.snap('list-default')
      await s.page.evaluate((selector) => {
        const tree = document.querySelector(selector)
        if (tree !== null) tree.scrollTop = tree.scrollHeight
      }, listSel(s).tree)
      await s.snap('list-bottom')
    },
  },
  {
    group: 'list',
    name: 'search',
    async run(s) {
      await s.open()
      await s.page.fill(listSel(s).search, 'api')
      await s.snap('search-hit')
      await s.page.fill(listSel(s).search, 'zzzz')
      await s.snap('search-none')
    },
  },
  {
    group: 'list',
    name: 'live-switch',
    async run(s) {
      await s.open()
      await s.page.click(listSel(s).live)
      await s.snap('live-only')
    },
  },
  {
    group: 'list',
    name: 'menus',
    async run(s) {
      await s.open()
      await contextMenu(s, row(s, API))
      await s.snap('menu-conversation')
      await s.page.locator(listSel(s).menuItem).first().click()
      await s.snap('menu-move')
      await s.page.keyboard.press('Escape')
      await contextMenu(s, folderRow(s, 'Work'))
      await s.snap('menu-folder')
    },
  },
  {
    group: 'list',
    name: 'folder-hover',
    desktopOnly: true,
    async run(s) {
      await s.open()
      await folderRow(s, 'api').hover()
      await s.snap('folder-hover')
    },
  },
  {
    group: 'list',
    name: 'folder-collapsed',
    async run(s) {
      await s.open()
      await folderRow(s, 'Work').click()
      await folderRow(s, 'github').click()
      await s.snap('folder-collapsed')
    },
  },
  {
    group: 'list',
    name: 'rail',
    desktopOnly: true,
    async run(s) {
      await s.open()
      await dragMid(s, s.page.locator(listSel(s).resizer), 60)
      await s.page.mouse.up()
      await s.snap('rail')
      await s.page.locator(listSel(s).resizer).dblclick()
      await s.prefs({ sidebarWidth: null })
    },
  },
  {
    group: 'list',
    name: 'drag-target',
    desktopOnly: true,
    async run(s) {
      await s.open()
      await s.page.evaluate(
        ([from, over, next]) => {
          const pick = (id: string): Element | null => document.querySelector(next === 'new' ? `[data-testid="row-${id}"]` : `.trow[data-id="${id}"]`)
          const source = pick(from)
          const target = pick(over)
          const transfer = new DataTransfer()
          source?.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }))
          target?.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }))
        },
        [GEMINI, LAB, s.next ? 'new' : 'old'] as const,
      )
      await s.snap('drag-target')
    },
  },
]
